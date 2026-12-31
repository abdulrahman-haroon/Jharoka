use serde::Serialize;
use serde_json::Value;

const MAX_TURNS: usize = 100;
const FULL_PERCENT: u8 = 75;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Turn {
    pub input: Option<u64>,
    pub cached: Option<u64>,
    pub output: Option<u64>,
    pub cost_usd: Option<f64>,
    pub tools: usize,
    pub checks_failed: bool,
    pub context: u64,
}

pub fn record(turns: &mut Vec<Turn>, result: &Value, spent_before: Option<f64>, resumed: bool, tools: usize) {
    let usage = &result["usage"];
    let written = usage["cache_creation_input_tokens"].as_u64().unwrap_or(0);
    let cost_usd = result["total_cost_usd"].as_f64().and_then(|total| match spent_before {
        Some(before) => Some((total - before).max(0.0)),
        None => (!resumed).then_some(total),
    });
    turns.push(Turn {
        input: usage["input_tokens"].as_u64().map(|i| i + written),
        cached: usage["cache_read_input_tokens"].as_u64(),
        output: usage["output_tokens"].as_u64(),
        cost_usd,
        tools,
        checks_failed: false,
        context: 0,
    });
    let over = turns.len().saturating_sub(MAX_TURNS);
    turns.drain(..over);
}

fn cached_share(t: &Turn) -> Option<f64> {
    let (input, cached) = (t.input?, t.cached?);
    (input + cached > 0).then(|| cached as f64 / (input + cached) as f64)
}

pub fn advice(turns: &[Turn], context_pct: Option<u8>) -> Vec<&'static str> {
    let mut advice = Vec::new();
    if context_pct.is_some_and(|p| p >= FULL_PERCENT) {
        advice.push("The conversation is getting full. Press Compact, or start a new chat.");
    }
    if let [.., a, b] = turns {
        if a.checks_failed && b.checks_failed {
            advice.push("Checks failed twice in a row. Try a smaller step, or a new chat.");
        }
        if let (Some(before), Some(now)) = (cached_share(a), cached_share(b))
            && now < before / 2.0
        {
            advice.push("Much less was reused from cache than last time, so that turn cost more.");
        }
    }
    advice
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn result(input: u64, cached: u64, total: f64) -> Value {
        json!({ "usage": { "input_tokens": input, "cache_read_input_tokens": cached, "output_tokens": 5 }, "total_cost_usd": total })
    }

    #[test]
    fn turns_record_the_cost_difference_and_signals_fire() {
        let mut turns = Vec::new();
        record(&mut turns, &result(100, 900, 0.5), None, false, 2);
        record(&mut turns, &result(900, 100, 0.75), Some(0.5), false, 0);
        assert_eq!((turns[0].cost_usd, turns[1].cost_usd), (Some(0.5), Some(0.25)));
        assert_eq!(advice(&turns, Some(80)).len(), 2);
        record(&mut turns, &json!({}), None, true, 0);
        assert_eq!((turns[2].input, turns[2].cost_usd), (None, None));
    }
}
