"""Stands in for ai.py, the shared AI connection. Tests replace its functions."""


class AiError(Exception):
    pass


class AiDown(AiError):
    pass


def configured():
    return False


def spent_this_month():
    return 0


def ask(*_args, **_kwargs):
    raise AssertionError("A test reached the real AI")


def data(label, value):
    return {"type": "text", "text": f"{label}: {value}"}
