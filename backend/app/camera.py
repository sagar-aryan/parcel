"""Photo capture (files on disk) + 20 GB storage-cap janitor.

Cameras aren't wired yet, so capture degrades gracefully: if a /dev/video
device is missing, we log the intent instead of failing. When the two USB
webcams are plugged in, set CAM_DEVICES and captures become real.
"""
import asyncio
import datetime as dt
import os
import shutil
from pathlib import Path

from . import db
from .config import settings

def _detect_usb_cameras() -> list[str]:
    """Capture-node paths for connected USB cameras, resolved from the stable
    by-path / by-id symlinks so it works regardless of /dev/videoN numbering or
    how many cameras are plugged in. Each UVC camera's `*-video-index0` is its
    capture node (index1 is the metadata companion). by-path is preferred because
    it is keyed by USB port, so two identical cameras don't collide."""
    from pathlib import Path as _P
    for base in ("/dev/v4l/by-path", "/dev/v4l/by-id"):
        d = _P(base)
        if not d.is_dir():
            continue
        nodes, seen = [], set()
        for link in sorted(d.iterdir()):
            # USB webcams only — skip the Pi's internal ISP/CSI video units, which
            # also expose *-video-index0 nodes under by-path (e.g. /dev/video19+).
            if link.name.endswith("-video-index0") and "usb" in link.name.lower():
                try:
                    real = str(link.resolve())
                except Exception:
                    continue
                if real not in seen:          # one physical camera -> one entry
                    seen.add(real)
                    nodes.append(real)
        if nodes:
            # order by /dev/videoN so cam0/cam1 line up with the MediaMTX config
            nodes.sort(key=lambda p: int("".join(c for c in p.rsplit("/", 1)[-1]
                                                 if c.isdigit()) or "0"))
            return nodes
    return []


_cams = _detect_usb_cameras()
# Per-slot env override wins; otherwise use the auto-detected USB cameras in
# order. A slot with no camera present is omitted entirely, so we never log
# phantom 'pending' captures for a camera that isn't plugged in.
CAM_DEVICES = {}
_c0 = os.getenv("CAM0_DEVICE") or (_cams[0] if len(_cams) > 0 else None)
_c1 = os.getenv("CAM1_DEVICE") or (_cams[1] if len(_cams) > 1 else None)
if _c0:
    CAM_DEVICES["cam0"] = _c0
if _c1:
    CAM_DEVICES["cam1"] = _c1


async def start_stream(reason: str = "") -> None:
    """Flag the live stream as active so the dashboard reveals it. The actual
    video is served on-demand by MediaMTX (cam.<domain>/cam0|cam1)."""
    await db.set_setting("stream_active", "1")
    await db.log_event("stream", detail={"action": "start", "reason": reason})


async def stop_stream(reason: str = "") -> None:
    # Changed to "1" as requested to keep the stream always alive on the dashboard
    await db.set_setting("stream_active", "1")
    await db.log_event("stream", detail={"action": "stop", "reason": reason})


def _photos_root() -> Path:
    p = Path(settings.photos_dir)
    p.mkdir(parents=True, exist_ok=True)
    return p


RTSP_BASE = os.getenv("RTSP_BASE", "rtsp://127.0.0.1:8554")


async def _run_ffmpeg(cmd: list[str], out_path: Path, timeout: float) -> bool:
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
        )
        await asyncio.wait_for(proc.wait(), timeout=timeout)
        return proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 0
    except Exception:
        try:
            proc.kill()          # don't leave a hung ffmpeg holding a handle
        except Exception:
            pass
        return False


async def _grab_from_stream(name: str, out_path: Path) -> bool:
    """Grab a frame from the always-running MediaMTX stream.

    Preferred over opening /dev/videoN directly: the encoders hold the V4L2
    devices open continuously, and a USB webcam only allows one capturing
    reader — a direct open fails with 'Device or resource busy'."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-nostdin", "-loglevel", "error",
        "-rtsp_transport", "tcp", "-i", f"{RTSP_BASE}/{name}",
        "-frames:v", "1", "-q:v", "3", "-y", str(out_path),
    ]
    return await _run_ffmpeg(cmd, out_path, timeout=15)


async def _ffmpeg_grab(device: str, out_path: Path) -> bool:
    """Fallback: grab straight off the capture device. Only succeeds when no
    encoder holds it (e.g. MediaMTX stopped)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-nostdin", "-loglevel", "error",
        "-f", "v4l2", "-video_size", "1920x1080", "-i", device,
        "-frames:v", "1", "-q:v", "3", "-y", str(out_path),
    ]
    return await _run_ffmpeg(cmd, out_path, timeout=8)


async def capture_all(event_id: int | None = None) -> None:
    ts = dt.datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
    day = dt.datetime.now().strftime("%Y%m%d")
    for name, device in CAM_DEVICES.items():
        out = _photos_root() / day / f"{name}_{ts}.jpg"
        # Stream first (the encoders hold the devices), device only as a
        # fallback for when MediaMTX isn't running.
        ok = await _grab_from_stream(name, out)
        if not ok and os.path.exists(device):
            ok = await _ffmpeg_grab(device, out)
        if ok:
            size = out.stat().st_size
            await db.execute(
                "INSERT INTO photos(event_id,path,bytes,camera) VALUES (?,?,?,?)",
                (event_id, str(out), size, name),
            )
        else:
            # neither source available -> record intent, no file
            await db.execute(
                "INSERT INTO photos(event_id,path,bytes,camera) VALUES (?,?,?,?)",
                (event_id, f"(pending:{name})", 0, name),
            )
    await enforce_cap()


async def enforce_cap() -> None:
    """Delete oldest photo files+rows until under the configured GB cap."""
    cap_gb = float(await db.get_setting("storage_cap_gb", "20"))
    cap_bytes = int(cap_gb * 1024**3)
    root = _photos_root()
    total, _, _ = shutil.disk_usage(root)  # placeholder; we sum tracked files
    used = sum(r["bytes"] for r in await db.fetchall("SELECT bytes FROM photos"))
    if used < cap_bytes:
        return
    target = int(cap_bytes * 0.9)
    rows = await db.fetchall(
        "SELECT id,path,bytes FROM photos WHERE bytes>0 ORDER BY taken_at ASC"
    )
    for r in rows:
        if used <= target:
            break
        try:
            Path(r["path"]).unlink(missing_ok=True)
        except Exception:
            pass
        await db.execute("DELETE FROM photos WHERE id=?", (r["id"],))
        used -= r["bytes"]
    await db.log_system(f"storage janitor ran, usage now ~{used//1024//1024} MB")
