"""Two fixed, phone-only connections to the local Craft demo. No HTTP or payload logs."""
import argparse
import asyncio
import ipaddress
import json
import os
from pathlib import Path
import ssl
import subprocess


def addresses(phone):
    status = json.loads(subprocess.check_output(["tailscale", "status", "--json"]))
    studio = status["Self"]
    peers = [peer for peer in status["Peer"].values()
             if peer["DNSName"].split(".")[0] == phone and peer["OS"] == "iOS"
             and peer["UserID"] == studio["UserID"] and peer["Online"]]
    if status["BackendState"] != "Running" or len(peers) != 1:
        raise SystemExit("Expected one online iPhone on the owner's tailnet.")
    own, device = studio["TailscaleIPs"][0], peers[0]["TailscaleIPs"][0]
    if any(ipaddress.ip_address(ip) not in ipaddress.ip_network("100.64.0.0/10") for ip in (own, device)):
        raise SystemExit("Tailnet IPv4 addresses required.")
    return own, device


async def pipe(reader, writer):
    while data := await reader.read(65536):
        writer.write(data)
        await writer.drain()


async def relay(reader, writer, phone, port):
    upstream = None
    jobs = []
    try:
        if writer.get_extra_info("peername")[0] != phone:
            return
        source, upstream = await asyncio.open_connection("127.0.0.1", port)
        jobs = [asyncio.create_task(pipe(reader, upstream)), asyncio.create_task(pipe(source, writer))]
        await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
    except OSError:
        pass
    finally:
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        if upstream:
            upstream.close()
        writer.close()


async def serve(folder, device):
    own, phone = addresses(device)
    if (folder / "Studio.txt").read_text().strip() != own:
        raise SystemExit("Rebuild for this Studio.")
    pid = int(subprocess.check_output(["lsof", "-nP", "-t", "-iTCP:3524", "-sTCP:LISTEN"]))
    cwd = subprocess.check_output(["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], text=True)
    if "n" + str(Path(__file__).resolve().parents[2]) not in cwd.splitlines():
        raise SystemExit("Port 3524 must belong to this Craft worktree.")
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(folder / "studio.pem", folder / "private.pem")

    def endpoint(public_port, local_port):
        return asyncio.start_server(lambda r, w: relay(r, w, phone, local_port),
                                    own, public_port, ssl=tls, ssl_handshake_timeout=8)

    async with await endpoint(33524, 3524), await endpoint(37321, 57321):
        print("Craft Preview ready for one iPhone.", flush=True)
        while True:
            await asyncio.sleep(5)
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                print("Studio app stopped, closing the phone preview.", flush=True)
                return


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("phone", help="iPhone's short MagicDNS name")
    args = parser.parse_args()
    asyncio.run(serve(args.folder, args.phone))
