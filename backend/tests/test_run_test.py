import importlib.util
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / "common" / "scripts" / "run_test.py"
SPEC = importlib.util.spec_from_file_location("run_test", SCRIPT)
run_test = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(run_test)


def test_runner_flags_are_forwarded_as_secondary_args(monkeypatch):
    steps = []
    monkeypatch.setattr(run_test, "run", lambda planned: steps.extend(planned) or 0)

    assert run_test.main(["--backend", "--pytest-args", "-x"]) == 0

    assert steps[0][1][-1] == "-x"


def test_single_vitest_flag_is_forwarded_with_selected_files(monkeypatch):
    steps = []
    monkeypatch.setattr(run_test, "run", lambda planned: steps.extend(planned) or 0)
    test_file = Path(__file__).resolve().parents[2] / "frontend" / "src" / "SizeControl.test.tsx"

    assert run_test.main([str(test_file), "--vitest-args", "--passWithNoTests"]) == 0

    assert steps[0][1][-1] == "--passWithNoTests"
