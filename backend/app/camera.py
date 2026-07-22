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

# Map logical name -> /dev path. The two USB webcams each expose an even
# capture node: usb-...1-2 -> /dev/video0, usb-...0-2 -> /dev/video2.
CAM_DEVICES = {
    "cam0": os.getenv("CAM0_DEVICE", "/dev/video0"),
    "cam1": os.getenv("CAM1_DEVICE", "/dev/video2"),
}


async def start_stream(reason: str = "") -> None:
    """Flag the live stream as active so the dashboard reveals it. The actual
    video is served on-demand by MediaMTX (cam.<domain>/cam0|cam1)."""
    await db.set_setting("stream_active", "1")
    await db.log_event("stream", detail={"action": "start", "reason": reason})


async def stop_stream(reason: str = "") -> None:
    await db.set_setting("stream_active", "0")
    await db.log_event("stream", detail={"action": "stop", "reason": reason})


def _photos_root() -> Path:
    p = Path(settings.photos_dir)
    p.mkdir(parents=True, exist_ok=True)
    return p


async def _ffmpeg_grab(device: str, out_path: Path) -> bool:
    """Grab one 1080p JPEG frame. Returns True on success."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-nostdin", "-loglevel", "error",
        "-f", "v4l2", "-video_size", "1920x1080", "-i", device,
        "-frames:v", "1", "-q:v", "3", "-y", str(out_path),
    ]
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
        )
        await asyncio.wait_for(proc.wait(), timeout=8)
        return proc.returncode == 0 and out_path.exists()
    except Exception:
        return False


async def capture_all(event_id: int | None = None) -> None:
    ts = dt.datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:-3]
    day = dt.datetime.now().strftime("%Y%m%d")
    for name, device in CAM_DEVICES.items():
        out = _photos_root() / day / f"{name}_{ts}.jpg"
        if os.path.exists(device) and await _ffmpeg_grab(device, out):
            size = out.stat().st_size
            await db.execute(
                "INSERT INTO photos(event_id,path,bytes,camera) VALUES (?,?,?,?)",
                (event_id, str(out), size, name),
            )
        else:
            # device absent -> record intent, no file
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
