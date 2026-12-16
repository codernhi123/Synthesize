from apps.backend.RAG.pipeline.ingestion import DataCleaner, TextChunker


def test_short_text_is_one_chunk():
    assert TextChunker(chunk_size=100, chunk_overlap=20).chunk("  Hello world.  ") == ["Hello world."]
    assert TextChunker().chunk("   ") == []


def test_chunks_respect_size_keep_every_word_and_overlap():
    words = [f"word{i}" for i in range(400)]
    text = " ".join(words)
    chunks = TextChunker(chunk_size=200, chunk_overlap=40).chunk(text)

    assert len(chunks) > 1
    assert all(len(chunk) <= 200 for chunk in chunks)
    seen = " ".join(chunks).split()
    assert set(seen) == set(words)
    # Each chunk after the first starts with words from the end of the previous one.
    for previous, current in zip(chunks, chunks[1:]):
        assert current.split()[0] in previous.split()


def test_paragraph_boundaries_are_preferred():
    paragraph_a = "Alpha sentence one. " * 5
    paragraph_b = "Beta sentence two. " * 5
    chunks = TextChunker(chunk_size=120, chunk_overlap=0).chunk(
        f"{paragraph_a.strip()}\n\n{paragraph_b.strip()}"
    )
    assert chunks[0].startswith("Alpha") and "Beta" not in chunks[0]
    assert chunks[-1].endswith("two.")


def test_unbroken_text_falls_back_to_character_slices():
    chunks = TextChunker(chunk_size=50, chunk_overlap=10).chunk("x" * 175)
    assert all(len(chunk) <= 50 for chunk in chunks)
    assert "".join(chunks).count("x") >= 175


def test_cleaner_keeps_paragraphs_and_strips_markup():
    assert DataCleaner.clean_text("a   b\t c\n\n\n\n d ") == "a b c\n\nd"
    html = "<p>Hello <b>there</b></p><script>alert(1)</script><style>p{}</style>&amp; bye"
    assert DataCleaner.clean_html(html) == "Hello there & bye"
