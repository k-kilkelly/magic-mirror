import numpy as np

from voice.endpointer import Endpointer, EndpointerConfig, Status

CHUNK = 1280  # 80 ms at 16 kHz


def quiet(n=1):
    return [np.random.default_rng(i).normal(0, 30, CHUNK).astype(np.int16) for i in range(n)]


def loud(n=1):
    t = np.arange(CHUNK) / 16000
    return [(3000 * np.sin(2 * np.pi * 220 * t)).astype(np.int16)] * n


def feed_all(ep, chunks):
    status = None
    for c in chunks:
        status = ep.feed(c)
        if status in (Status.DONE, Status.NO_SPEECH, Status.TOO_LONG):
            break
    return status


def test_speech_then_silence_is_done():
    ep = Endpointer(EndpointerConfig(silence_ms=800))
    assert feed_all(ep, quiet(3)) is Status.WAITING
    assert feed_all(ep, loud(10)) is Status.SPEECH
    assert feed_all(ep, quiet(20)) is Status.DONE


def test_short_pause_does_not_end_utterance():
    ep = Endpointer(EndpointerConfig(silence_ms=800))
    feed_all(ep, loud(5))
    assert feed_all(ep, quiet(4)) is Status.SPEECH   # 320 ms pause
    assert feed_all(ep, loud(5)) is Status.SPEECH


def test_no_speech_times_out():
    ep = Endpointer(EndpointerConfig(no_speech_timeout_s=1.0))
    assert feed_all(ep, quiet(30)) is Status.NO_SPEECH


def test_max_length():
    ep = Endpointer(EndpointerConfig(max_utterance_s=2.0))
    assert feed_all(ep, loud(40)) is Status.TOO_LONG
