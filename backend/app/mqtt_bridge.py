"""Bridges MQTT (ESP32 nodes) <-> the state machine.

paho runs its network loop in its own thread; incoming messages are marshalled
onto the asyncio loop with run_coroutine_threadsafe. Outgoing publishes are
thread-safe and called synchronously from the state machine.
"""
import asyncio
import json
import logging

import paho.mqtt.client as mqtt

from .config import settings

log = logging.getLogger("mqtt")

SUBSCRIPTIONS = [
    ("parcel/ui/evt/#", 1),
    ("parcel/control/evt/#", 1),
    ("parcel/system/heartbeat/#", 0),
]


class MqttBridge:
    def __init__(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop
        self.sm = None  # set via attach()
        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2, client_id="pi-backend"
        )
        self.client.username_pw_set(settings.mqtt_user, settings.mqtt_pass)
        self.client.on_connect = self._on_connect
        self.client.on_message = self._on_message
        self.connected = False

    def attach(self, state_machine):
        self.sm = state_machine

    def start(self):
        self.client.connect_async(settings.mqtt_host, settings.mqtt_port, keepalive=30)
        self.client.loop_start()

    def stop(self):
        self.client.loop_stop()
        self.client.disconnect()

    # publish is thread-safe; state machine calls it directly
    def publish(self, topic: str, payload: dict, qos: int = 1, retain: bool = False):
        self.client.publish(topic, json.dumps(payload), qos=qos, retain=retain)

    # ---------- paho callbacks (run in paho thread) ----------
    def _on_connect(self, client, userdata, flags, reason_code, properties):
        if reason_code == 0:
            self.connected = True
            for topic, qos in SUBSCRIPTIONS:
                client.subscribe(topic, qos)
            log.info("MQTT connected, subscribed")
        else:
            log.error("MQTT connect failed: %s", reason_code)

    def _on_message(self, client, userdata, msg):
        try:
            payload = json.loads(msg.payload.decode() or "{}")
        except Exception:
            payload = {"raw": msg.payload.decode(errors="replace")}
        # hop onto the asyncio loop
        asyncio.run_coroutine_threadsafe(
            self._dispatch(msg.topic, payload), self.loop
        )

    async def _dispatch(self, topic: str, payload: dict):
        if self.sm is None:
            return
        try:
            if topic == "parcel/ui/evt/keypad":
                code = str(payload.get("otp") or payload.get("code") or "")
                if code:
                    await self.sm.submit_otp(code, source="keypad")
            elif topic == "parcel/ui/evt/fingerprint":
                if payload.get("matched"):
                    await self.sm.fingerprint(int(payload.get("slot", 0)))
            elif topic == "parcel/ui/evt/hall":
                ev = payload.get("event")  # 'opened' | 'closed'
                if ev == "opened":
                    await self.sm.door_opened()
                elif ev == "closed":
                    await self.sm.door_closed()
            elif topic == "parcel/ui/evt/gps":
                await self.sm.gps_update(
                    float(payload.get("lat")), float(payload.get("lng")),
                    payload.get("accuracy"),
                )
            elif topic == "parcel/control/evt/tamper":
                await self.sm.tamper(payload)
            elif topic == "parcel/control/evt/stepper":
                await self.sm.on_stepper_result(
                    str(payload.get("result", "")), payload
                )
            elif topic == "parcel/control/evt/door":
                ev = payload.get("event")
                if ev == "opened":
                    await self.sm.door_opened()
                elif ev == "closed":
                    await self.sm.door_closed()
            # heartbeats / acks: could update a liveness table here
        except Exception:
            log.exception("dispatch error on %s", topic)
