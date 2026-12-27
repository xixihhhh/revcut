"""Independent interchange check against the pinned OpenTimelineIO Python implementation."""
import sys
import opentimelineio as otio

assert otio.__version__ == "0.18.1"
timeline = otio.adapters.read_from_file(sys.argv[1])
assert abs(timeline.duration().to_seconds() - 19.4) < 1e-8
assert len(timeline.tracks) == 7
assert len(timeline.tracks.markers) == 12
audio = [t for t in timeline.tracks if t.kind == "Audio"]
assert len(audio) == 3
assert sum(t.enabled and t[0].enabled for t in audio) == 1
assert all(abs(t.duration().to_seconds() - 19.4) < 1e-8 for t in audio)
assert sum(isinstance(c.media_reference, otio.schema.GeneratorReference) for c in timeline.find_clips()) == 27
otio.adapters.write_to_file(timeline, sys.argv[2])
