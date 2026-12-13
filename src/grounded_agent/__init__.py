"""Observation-grounded self-modeling agent.

The package is split by responsibility:
    env       - the hidden-rule crafting world and the per-run session
    llm       - the model client, prompts and structured response types
    agents    - the experimental arms (A and B so far)
    runner    - event logging, storage and the experiment loop
    analysis  - metrics, statistics and the final report
    api       - FastAPI server for the dashboard
"""

import os

# numpy's OpenBLAS reserves a buffer per CPU thread when it loads, about 1 GB
# on Windows, and the analysis here is far too small to need it. Without this
# a long dashboard session can run a laptop out of memory.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

__version__ = "0.1.0"
