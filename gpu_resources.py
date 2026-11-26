"""One cancellable FIFO slot shared by CUDA upscaling and TRELLIS."""
import threading
from collections import deque
from contextlib import contextmanager

_condition=threading.Condition()
_waiting=deque()
_owner=None

def status():
    with _condition:return {'busy':_owner is not None,'owner':dict(_owner) if _owner else None,'waiting':[dict(v) for v in _waiting]}

@contextmanager
def reserve(kind,job_id,cancelled=lambda:False,on_wait=lambda:None):
    global _owner
    ticket={'kind':kind,'id':job_id};acquired=False
    with _condition:
        _waiting.append(ticket)
    try:
        notified=False
        while True:
            if cancelled():raise InterruptedError('Cancelled while waiting for the GPU.')
            with _condition:
                if _owner is None and _waiting and _waiting[0] is ticket:
                    _waiting.popleft();_owner=ticket;acquired=True;break
                _condition.wait(timeout=.2)
            if not notified:on_wait();notified=True
        yield
    finally:
        with _condition:
            if acquired and _owner is ticket:_owner=None
            elif ticket in _waiting:_waiting.remove(ticket)
            _condition.notify_all()
