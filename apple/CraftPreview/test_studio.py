import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch

from studio import addresses, relay


class PreviewTests(unittest.IsolatedAsyncioTestCase):
    def test_only_the_named_online_phone_owned_by_the_studio_user(self):
        local = {"UserID": 1, "TailscaleIPs": ["100.64.0.1"]}
        phone = {"UserID": 1, "TailscaleIPs": ["100.64.0.2"], "DNSName": "phone.example.",
                 "OS": "iOS", "Online": True}
        data = {"BackendState": "Running", "Self": local, "Peer": {"p": phone}}
        with patch("studio.subprocess.check_output", side_effect=lambda _: json.dumps(data)):
            self.assertEqual(addresses("phone"), ("100.64.0.1", "100.64.0.2"))
            for changes in [dict(UserID=2), dict(OS="macOS"), dict(Online=False),
                            dict(TailscaleIPs=["192.168.0.1"]), dict(DNSName="other.example.")]:
                data["Peer"]["p"] = {**phone, **changes}
                with self.assertRaises(SystemExit):
                    addresses("phone")

    async def test_other_tailnet_peer_cannot_open_either_service(self):
        with patch("studio.asyncio.open_connection", new_callable=AsyncMock) as dial:
            for port in (3524, 57321):
                writer = unittest.mock.Mock()
                writer.get_extra_info.return_value = ("100.64.0.3", 1234)
                await relay(asyncio.StreamReader(), writer, "100.64.0.2", port)
                writer.close.assert_called_once()
            dial.assert_not_awaited()
