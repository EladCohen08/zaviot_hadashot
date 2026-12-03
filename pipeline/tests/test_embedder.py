from __future__ import annotations

import numpy as np
import pytest

from tests.fakes import FakeEmbedder
from zaviot_pipeline.embedder import EmbeddingError, check_vectors


def test_fake_groups_by_topic() -> None:
    v = FakeEmbedder().embed(["iran: missiles hit", "iran: sirens in north", "budget: vote tonight"])
    assert v.dtype == np.float32
    np.testing.assert_allclose(np.linalg.norm(v, axis=1), 1, atol=1e-6)
    assert v[0] @ v[1] > 0.95
    assert v[0] @ v[2] < 0.7


@pytest.mark.parametrize(
    ("bad", "msg"),
    [
        (np.zeros((2, 4)), "zero vector"),
        (np.full((2, 4), np.nan), "NaN"),
        (np.ones((3, 4)), "shape"),
    ],
)
def test_check_vectors_raises_instead_of_filling(bad: np.ndarray, msg: str) -> None:
    with pytest.raises(EmbeddingError, match=msg):
        check_vectors(bad, 2, 4)


def test_failure_raises() -> None:
    with pytest.raises(EmbeddingError):
        FakeEmbedder(fail=True).embed(["x"])
