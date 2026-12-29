from __future__ import annotations

import io
import socket
import subprocess
import threading
import time
from pathlib import Path

import pytest
from PIL import Image

from conxa_compile.recorder import screencast_video as sv
from conxa_compile.video.ffmpeg import find_ffmpeg as _find_ffmpeg


def _extract_frame(
    ffmpeg: str,
    video_path: Path,
    out_path: Path,
    timestamp_ms: int,
) -> None:
    """Extract a single frame at the given timestamp. Raises on failure."""
    if timestamp_ms < 0:
        timestamp_ms = 0
    seconds = timestamp_ms / 1000.0
    cmd = [
        ffmpeg,
        "-y",  # overwrite
        "-ss", f"{seconds:.3f}",
        "-i", str(video_path),
        "-frames:v", "1",
        "-q:v", "2",
        "-loglevel", "error",
        str(out_path),
    ]
    try:
        # stdin=DEVNULL: without it ffmpeg inherits the backend process's stdin
        # (the Electron<->Python JSON-RPC pipe) and can hang past exit waiting
        # on it instead of closing. timeout=30 is generous headroom over the
        # ~0.2s/frame measured cost — it exists to bound a genuine hang, not
        # normal decode time.
        result = subprocess.run(
            cmd, capture_output=True, timeout=30, stdin=subprocess.DEVNULL
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        raise RuntimeError(f"ffmpeg invocation failed: {exc!s} (cmd={' '.join(cmd)})") from exc

    if result.returncode != 0:
        stderr_snippet = result.stderr.decode("utf-8", errors="replace")[:500]
        raise RuntimeError(
            f"ffmpeg exited {result.returncode} extracting {out_path.name}: {stderr_snippet}"
        )
    if not out_path.is_file() or out_path.stat().st_size == 0:
        raise RuntimeError(f"ffmpeg produced empty/missing frame: {out_path}")


class _Pipe:
    def __init__(self) -> None:
        self.frames: list[bytes] = []

    def write(self, buf: bytes) -> None:
        self.frames.append(buf)


def _video(start_wall_ms: int = 10_000) -> tuple[sv.ScreencastVideo, _Pipe]:
    video = sv.ScreencastVideo("ws://unused", "out.webm", "ffmpeg")
    pipe = _Pipe()
    video._ff = type("FF", (), {"stdin": pipe})()
    video._base = 1.0
    video.start_wall_ms = start_wall_ms
    return video, pipe


def _jpeg(size: tuple[int, int], page: tuple[int, int], color=(255, 0, 0)) -> bytes:
    img = Image.new("RGB", size, (255, 255, 255))
    img.paste(Image.new("RGB", page, color), (0, 0))
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=95)
    return out.getvalue()


def test_first_frame_backfills_from_second_zero() -> None:
    video, pipe = _video()
    video._write(b"A", 1.0, 10.200)  # 200 ms in -> slot 5
    assert pipe.frames == [b"A"] * 5


def test_frames_repeat_until_the_next_one_and_late_frames_replace_pending() -> None:
    video, pipe = _video()
    video._write(b"A", 1.0, 10.000)
    video._write(b"B", 1.0, 10.130)  # slot ceil(3.25) = 4 -> A fills 0..3
    assert pipe.frames == [b"A"] * 4
    video._write(b"C", 1.0, 10.100)  # late (slot 3 < 4): replaces B, nothing written
    assert pipe.frames == [b"A"] * 4
    video._write(b"D", 1.0, 10.200)  # slot 5 -> C fills slot 4
    assert pipe.frames == [b"A"] * 4 + [b"C"]


def test_frame_slot_uses_ceil() -> None:
    video, _ = _video()
    assert video._frame_no(10.001) == 1
    assert video._frame_no(10.040) == 1
    assert video._frame_no(9.0) == 0


def test_page_fraction_comes_from_the_panel_scale_and_the_frame_size() -> None:
    video, _ = _video()
    video._scale = 0.640625
    # Build Studio's panel: the frame is the shrunk view, so the page fills it.
    assert video._fraction({"deviceWidth": 820}) == pytest.approx(1.0)
    # A frame the size of the unshrunk page: the page covers only its top-left 64%.
    assert video._fraction({"deviceWidth": 1280}) == pytest.approx(0.640625)
    assert video._fraction({}) == pytest.approx(0.640625)


def test_ffmpeg_args_crop_the_page_region_back_to_css_pixels() -> None:
    args = sv.ffmpeg_args(0.64)
    vf = args[args.index("-vf") + 1]
    assert vf.startswith("crop=trunc(iw*0.640000):trunc(ih*0.640000):0:0,scale=1280:720")
    assert args[args.index("-r") + 1] == "25"
    assert sv.ffmpeg_args(3.0)[-1].startswith("crop=trunc(iw*1.000000)")


def test_reshape_moves_the_page_region_to_the_starting_scale() -> None:
    # A 1600x900 frame (125% display) with a red page drawn at scale 0.5; recording started at 0.8.
    out = Image.open(io.BytesIO(sv.reshape(_jpeg((1600, 900), (800, 450)), 0.5, 0.8))).convert("RGB")
    assert out.size == (1600, 900)
    assert out.getpixel((1270, 710))[0] > 200 and out.getpixel((1270, 710))[1] < 60  # inside 1280x720
    assert out.getpixel((1300, 740)) == pytest.approx((128, 128, 128), abs=6)  # outside: padding


def test_frames_off_the_starting_scale_are_reshaped() -> None:
    video, pipe = _video()
    video._base = 0.8
    frame = _jpeg((1600, 900), (800, 450))
    video._write(frame, 0.5, 10.000)
    video._write(frame, 0.5, 10.080)
    assert video.frames_reshaped == 1
    assert pipe.frames[0] != frame


def test_a_page_that_fills_the_frame_gets_its_height_from_the_frame() -> None:
    video, _ = _video()
    video._scale = 0.71875  # a 920x800 view: 1280 * 0.71875 = 920
    assert video._geometry({"deviceWidth": 920, "deviceHeight": 800}) == (1.0, 1112)  # 1113 rounded down to even
    # Enlarged past 1280 (a 1600x900 pane): the scale is no longer capped at 1, so the page still fills it.
    video._scale = 1.25
    assert video._geometry({"deviceWidth": 1600, "deviceHeight": 900}) == (1.0, 720)
    # A frame much bigger than the page (a corner layout) keeps the legacy fraction and height.
    video._scale = 0.5
    assert video._geometry({"deviceWidth": 1600, "deviceHeight": 900}) == (pytest.approx(0.4), 720)


def test_ffmpeg_args_take_the_page_height() -> None:
    vf = sv.ffmpeg_args(1.0, 1112)[-1]
    assert "scale=1280:1112" in vf and vf.endswith("crop=1280:1112:0:0")


def test_reshape_to_a_different_height_is_top_anchored() -> None:
    # A frame whose page is 1280x900 (frame = page box, 640x450 px), redrawn for a video made at 1280x720.
    frame = _jpeg((640, 450), (640, 450), (255, 0, 0))
    out = Image.open(io.BytesIO(sv.reshape(frame, 1.0, 1.0, 900, 720))).convert("RGB")
    assert out.size == (640, 450)
    # 720 of its 900 rows are kept (ffmpeg then cuts the region 640x450 -> 1280x720): the top rows are red.
    assert out.getpixel((300, 10))[0] > 200 and out.getpixel((300, 10))[1] < 60
    # A shorter page (600 tall) is padded grey below.
    short = Image.open(io.BytesIO(sv.reshape(_jpeg((640, 300), (640, 300)), 1.0, 1.0, 600, 720))).convert("RGB")
    assert short.getpixel((300, 10))[0] > 200
    assert short.getpixel((300, 290)) == pytest.approx((128, 128, 128), abs=6)


def test_frames_of_another_height_are_reshaped_and_the_first_one_fixes_the_size() -> None:
    video, pipe = _video()
    frame = _jpeg((640, 450), (640, 450))
    video._base_h = 720
    video._write(frame, 1.0, 10.000, 900)
    video._write(frame, 1.0, 10.080, 900)  # a frame is written when the next one arrives: the first, 900 vs 720 -> reshaped
    assert video.frames_reshaped == 1
    video._write(frame, 1.0, 10.160, 721)  # writes the second 900 one -> reshaped
    video._write(frame, 1.0, 10.240, 721)  # writes the 721 one: within HEIGHT_SLACK of the base, left alone
    assert video.frames_reshaped == 2


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_records_a_page_with_frames_on_the_wall_clock(tmp_path) -> None:
    ffmpeg = _find_ffmpeg()
    if not ffmpeg:
        pytest.skip("ffmpeg not available")
    sync_api = pytest.importorskip("playwright.sync_api")
    port = _free_port()
    with sync_api.sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=[f"--remote-debugging-port={port}"])
        except Exception as exc:  # browsers not installed on this machine
            pytest.skip(f"chromium unavailable: {exc}")
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.set_content("<body style='margin:0;background:#f00'></body>")
        target_id = page.context.new_cdp_session(page).send("Target.getTargetInfo")["targetInfo"]["targetId"]
        video = sv.ScreencastVideo(f"ws://127.0.0.1:{port}/devtools/page/{target_id}",
                                   tmp_path / "recording.webm", ffmpeg)
        video.start()
        # Headless Chromium only sends a frame on repaint (a visible view sends one on start).
        page.evaluate("document.body.style.background = '#fe0000'")
        deadline = time.time() + 5
        while video.frames_received == 0 and time.time() < deadline:
            page.wait_for_timeout(50)
        page.wait_for_timeout(1200)
        page.evaluate("document.body.style.background = '#00f'")
        switched_ms = int(time.time() * 1000)
        page.wait_for_timeout(1200)
        result = video.stop()
        browser.close()

    assert video.frames_received > 0
    offset = switched_ms - result["start_wall_ms"]
    before, after = tmp_path / "before.png", tmp_path / "after.png"
    _extract_frame(ffmpeg, tmp_path / "recording.webm", before, offset - 400)
    _extract_frame(ffmpeg, tmp_path / "recording.webm", after, offset + 400)
    r, _, b = Image.open(before).convert("RGB").getpixel((640, 360))
    assert r > 200 and b < 60
    assert Image.open(after).size == (1280, 720)
    r, _, b = Image.open(after).convert("RGB").getpixel((640, 360))
    assert b > 200 and r < 60


def test_a_discarded_video_does_not_write_out_the_idle_time(tmp_path) -> None:
    """PG-12: an hour with nothing new on the page is 90,000 frames, minutes of encoding, all for a file nobody keeps."""
    ffmpeg = _find_ffmpeg()
    if not ffmpeg:
        pytest.skip("ffmpeg not available")
    video = sv.ScreencastVideo("ws://unused", tmp_path / "recording.webm", ffmpeg)
    video.start_wall_ms = int((time.time() - 3600) * 1000)
    video._write(_jpeg((1280, 720), (1280, 720)), 1.0, time.time() - 3599)
    failed: list[Exception] = []

    def _stop() -> None:
        try:
            video.stop()
        except Exception as exc:  # noqa: BLE001
            failed.append(exc)

    finishing = threading.Thread(target=_stop, daemon=True)
    finishing.start()
    time.sleep(0.5)  # the padding has begun, as when the browser was closed by hand before Discard
    video.discard()
    finishing.join(timeout=5)
    assert not finishing.is_alive() and video._ff.wait(timeout=5) is not None
    assert video.frames_written < 90_000
