class EngineError(Exception):
    """Erro com código do contrato (bad_job, video_open, frame_range, internal)."""

    EXIT_CODES = {"bad_job": 2, "video_open": 2, "frame_range": 2}

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message

    @property
    def exit_code(self):
        return self.EXIT_CODES.get(self.code, 1)


class Cancelled(Exception):
    """O painel pediu para parar (linha 'cancel', fim do stdin ou Ctrl+C)."""
