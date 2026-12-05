"""The router lives in conxa_core so a company computer can call the company's own AI directly."""

import sys

from conxa_core.llm import router as _router

sys.modules[__name__] = _router
