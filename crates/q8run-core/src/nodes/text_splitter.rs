//! Text Splitter node: splits text into chunks for embedding/RAG pipelines.
//!
//! Supports multiple splitting strategies:
//!   - "fixed": split by character count with overlap
//!   - "sentences": split on sentence boundaries
//!   - "paragraphs": split on `separator` (default: a blank line)
//!   - "tokens": approximate token count based on character count
//!
//! Outputs:
//!   - "chunks" port: array of text chunks with metadata
//!   - "error" port: on processing errors

use crate::configure_fields;
use crate::engine::NodeExecutor;
use crate::error::Q8Result;
use crate::message::FlowMessage;
use crate::node_factory;
use crate::utils::extract::TEXT_FIELDS;
use crate::utils::node_helpers::error_output;
use tracing::info;

pub struct TextSplitterNode {
    name: String,
    strategy: String,
    chunk_size: usize,
    overlap: usize,
    /// What separates paragraphs (strategy "paragraphs"); empty = a blank line.
    separator: String,
}

#[async_trait::async_trait]
impl NodeExecutor for TextSplitterNode {
    async fn process(&self, msg: FlowMessage) -> Q8Result<Vec<FlowMessage>> {
        if self.chunk_size == 0 || self.overlap >= self.chunk_size {
            return Ok(error_output(
                &msg,
                "Text splitter needs chunkSize > 0 and overlap smaller than chunkSize",
            ));
        }
        let text = crate::utils::extract::extract_text(&msg.payload, TEXT_FIELDS);
        if text.is_empty() {
            return Ok(error_output(&msg, "No text found in message"));
        }

        info!(
            node = %self.name,
            strategy = %self.strategy,
            text_len = text.len(),
            "Splitting text"
        );

        let chunks = match self.strategy.as_str() {
            "sentences" => split_by_sentences(&text, self.chunk_size, self.overlap),
            "paragraphs" => {
                split_by_paragraphs(&text, &self.separator, self.chunk_size, self.overlap)
            }
            "tokens" => split_by_tokens(&text, self.chunk_size, self.overlap),
            _ => split_by_fixed(&text, self.chunk_size, self.overlap), // default to fixed
        };

        let total_chunks = chunks.len();
        let chunks_json: Vec<serde_json::Value> = chunks
            .into_iter()
            .enumerate()
            .map(|(idx, (text, start, end))| {
                serde_json::json!({
                    "text": text,
                    "index": idx,
                    "start": start,
                    "end": end,
                })
            })
            .collect();

        let output_payload = serde_json::json!({
            "chunks": chunks_json,
            "total_chunks": total_chunks,
            "strategy": self.strategy,
        });

        info!(node = %self.name, total_chunks = total_chunks, "Text split complete");
        Ok(vec![msg.derive(msg.source_node, "chunks", output_payload)])
    }

    async fn configure(&mut self, config: serde_json::Value) -> Q8Result<()> {
        configure_fields!(config, self,
            "name" => name: str,
            "strategy" => strategy: str,
            "chunkSize" => chunk_size: usize,
            "overlap" => overlap: usize,
            "separator" => separator: str,
        );
        Ok(())
    }

    async fn validate(&self) -> Q8Result<()> {
        if self.chunk_size == 0 {
            return Err(crate::error::Q8Error::Internal(
                "Text splitter requires chunkSize > 0".to_string(),
            ));
        }
        if self.overlap >= self.chunk_size {
            return Err(crate::error::Q8Error::Internal(
                "Text splitter overlap must be less than chunkSize".to_string(),
            ));
        }
        Ok(())
    }

    fn node_type(&self) -> &str {
        "text-splitter"
    }
}

/// Split text by fixed character count with overlap. Sizes are in characters
/// and offsets are byte offsets on character boundaries, so multibyte text is
/// never cut in the middle of a character. `chunk_size` must be positive and
/// `overlap` smaller than it (process() checks), or it could not advance.
fn split_by_fixed(text: &str, chunk_size: usize, overlap: usize) -> Vec<(String, usize, usize)> {
    let bounds: Vec<usize> = text
        .char_indices()
        .map(|(i, _)| i)
        .chain(std::iter::once(text.len()))
        .collect();
    let chars = bounds.len() - 1;
    let mut chunks = Vec::new();
    let mut start = 0;
    while start < chars {
        let end = (start + chunk_size).min(chars);
        chunks.push((
            text[bounds[start]..bounds[end]].to_string(),
            bounds[start],
            bounds[end],
        ));
        if end >= chars {
            break;
        }
        start = end - overlap;
    }
    chunks
}

/// Byte spans of the sentences of `text`. A sentence ends at `.`, `!` or `?`
/// followed by whitespace or the end of the text, and keeps its punctuation.
fn sentence_spans(text: &str) -> Vec<(usize, usize)> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut spans = Vec::new();
    let mut start: Option<usize> = None;
    for (i, &(byte, c)) in chars.iter().enumerate() {
        if start.is_none() {
            if c.is_whitespace() {
                continue;
            }
            start = Some(byte);
        }
        if matches!(c, '.' | '!' | '?')
            && chars
                .get(i + 1)
                .is_none_or(|&(_, next)| next.is_whitespace())
        {
            if let Some(s) = start.take() {
                spans.push((s, byte + c.len_utf8()));
            }
        }
    }
    if let Some(s) = start {
        let end = text.trim_end().len();
        if end > s {
            spans.push((s, end));
        }
    }
    spans
}

/// Byte spans of the non-empty paragraphs (separated by a blank line).
fn paragraph_spans(text: &str, separator: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut from = 0;
    let mut push = |segment_start: usize, segment_end: usize| {
        let segment = &text[segment_start..segment_end];
        let trimmed = segment.trim();
        if !trimmed.is_empty() {
            let lead = segment.len() - segment.trim_start().len();
            spans.push((segment_start + lead, segment_start + lead + trimmed.len()));
        }
    };
    for (at, _) in text.match_indices(separator) {
        push(from, at);
        from = at + separator.len();
    }
    push(from, text.len());
    spans
}

/// Groups consecutive spans into chunks of at most `chunk_size` characters (a
/// single longer span stays whole). A chunk after the first starts with the
/// last `overlap` characters of the one before it.
fn group_spans(
    text: &str,
    spans: &[(usize, usize)],
    chunk_size: usize,
    overlap: usize,
) -> Vec<(String, usize, usize)> {
    let mut chunks = Vec::new();
    let mut current: Option<(usize, usize)> = None;
    let mut tail = String::new();

    let flush = |current: (usize, usize), tail: &mut String, chunks: &mut Vec<_>| {
        let body = &text[current.0..current.1];
        let chunk = if tail.is_empty() {
            body.to_string()
        } else {
            format!("{tail} {body}")
        };
        chunks.push((chunk, current.0, current.1));
        let count = body.chars().count();
        let skipped: String = body.chars().skip(count.saturating_sub(overlap)).collect();
        *tail = if overlap == 0 {
            String::new()
        } else {
            skipped.trim_start().to_string()
        };
    };

    for &(start, end) in spans {
        match current {
            None => current = Some((start, end)),
            Some((cs, _)) => {
                let size = tail.chars().count() + 1 + text[cs..end].chars().count();
                if size > chunk_size {
                    flush(current.take().unwrap_or((cs, cs)), &mut tail, &mut chunks);
                    current = Some((start, end));
                } else {
                    current = Some((cs, end));
                }
            }
        }
    }
    if let Some(last) = current {
        flush(last, &mut tail, &mut chunks);
    }
    chunks
}

/// Split text by sentence boundaries.
fn split_by_sentences(
    text: &str,
    chunk_size: usize,
    overlap: usize,
) -> Vec<(String, usize, usize)> {
    group_spans(text, &sentence_spans(text), chunk_size, overlap)
}

/// Split text by paragraph boundaries (blank lines).
fn split_by_paragraphs(
    text: &str,
    separator: &str,
    chunk_size: usize,
    overlap: usize,
) -> Vec<(String, usize, usize)> {
    // The editor shows "\n" as typed text; turn the common escapes into characters.
    let separator = separator.replace("\\n", "\n").replace("\\t", "\t");
    let separator = if separator.is_empty() {
        "\n\n"
    } else {
        &separator
    };
    group_spans(text, &paragraph_spans(text, separator), chunk_size, overlap)
}

/// Split by approximate token count (rough estimate: 4 characters per token).
fn split_by_tokens(text: &str, token_limit: usize, overlap: usize) -> Vec<(String, usize, usize)> {
    split_by_fixed(text, token_limit * 4, overlap * 4)
}

node_factory!(TextSplitterNodeFactory, TextSplitterNode, "text-splitter", {
    name: "TextSplitter".to_string(),
    strategy: "fixed".to_string(),
    chunk_size: 512,
    overlap: 50,
    separator: String::new()
});

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::NodeExecutorFactory;
    use serde_json::json;
    use uuid::Uuid;

    async fn split(config: serde_json::Value, text: &str) -> (String, serde_json::Value) {
        let node = TextSplitterNodeFactory.create(config).await.unwrap();
        let msg = FlowMessage::new(Uuid::nil(), "input", json!({"text": text}), Uuid::now_v7());
        let out = tokio::time::timeout(std::time::Duration::from_secs(5), node.process(msg))
            .await
            .expect("the splitter did not terminate")
            .unwrap()
            .remove(0);
        (out.source_port, out.payload)
    }

    #[tokio::test]
    async fn a_paragraph_separator_is_honoured() {
        let (port, out) = split(
            json!({"strategy": "paragraphs", "chunkSize": 5, "overlap": 0, "separator": "---"}),
            "alpha---beta\n\ngamma",
        )
        .await;
        assert_eq!(port, "chunks");
        assert_eq!(texts(&out), vec!["alpha", "beta\n\ngamma"]);
        // The escaped form typed in the editor works too.
        let (_, out) = split(
            json!({"strategy": "paragraphs", "chunkSize": 5, "overlap": 0, "separator": "\\n"}),
            "alpha\nbeta",
        )
        .await;
        assert_eq!(texts(&out), vec!["alpha", "beta"]);
    }

    fn texts(payload: &serde_json::Value) -> Vec<String> {
        payload["chunks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["text"].as_str().unwrap().to_string())
            .collect()
    }

    #[tokio::test]
    async fn settings_that_cannot_advance_are_an_error_not_an_endless_loop() {
        for config in [
            json!({"strategy": "fixed", "chunkSize": 0}),
            json!({"strategy": "fixed", "chunkSize": 5, "overlap": 5}),
            json!({"strategy": "tokens", "chunkSize": 2, "overlap": 9}),
            json!({"strategy": "sentences", "chunkSize": 0}),
        ] {
            let (port, _) = split(config.clone(), "some text to split").await;
            assert_eq!(port, "error", "{config}");
        }
    }

    #[tokio::test]
    async fn multibyte_text_is_split_by_characters_without_losing_any() {
        let (port, out) = split(
            json!({"strategy": "fixed", "chunkSize": 2, "overlap": 0}),
            "ééé",
        )
        .await;
        assert_eq!(port, "chunks");
        assert_eq!(texts(&out), vec!["éé", "é"]);
        let (_, out) = split(
            json!({"strategy": "fixed", "chunkSize": 4, "overlap": 1}),
            "日本語のテキスト",
        )
        .await;
        assert_eq!(texts(&out), vec!["日本語の", "のテキス", "スト"]);
        let (_, out) = split(
            json!({"strategy": "tokens", "chunkSize": 1, "overlap": 0}),
            "éééééé",
        )
        .await;
        assert_eq!(texts(&out), vec!["éééé", "éé"]);
    }

    #[tokio::test]
    async fn sentences_keep_their_punctuation_and_overlap_repeats_the_tail() {
        let text = "First one. Second one! Third one? Last.";
        let (_, out) = split(
            json!({"strategy": "sentences", "chunkSize": 25, "overlap": 0}),
            text,
        )
        .await;
        assert_eq!(
            texts(&out),
            vec!["First one. Second one!", "Third one? Last."]
        );

        let (_, out) = split(
            json!({"strategy": "sentences", "chunkSize": 30, "overlap": 5}),
            text,
        )
        .await;
        let chunks = texts(&out);
        assert_eq!(chunks.len(), 2, "{chunks:?}");
        // The second chunk starts with the end of the first, not its beginning.
        assert!(chunks[1].starts_with("one! "), "{chunks:?}");
        assert!(!chunks[1].starts_with("First"), "{chunks:?}");
    }
}
