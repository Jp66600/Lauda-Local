import type { JobOptions, Preferences } from './types';

// Only presentation changes with ui_mode. Never normalize or rewrite job options here.
const advancedDefaults: Partial<JobOptions> = {
  device: 'auto', compute_type: 'auto', batch_size: 0, beam_size: 5, temperature: 0,
  asr_translate: false, asr_second_pass: false, asr_review_model: '', asr_review_logprob: -1,
  asr_review_no_speech: 0.6, asr_review_compression: 2.4,
  diarize_backend: 'auto', num_speakers: null, min_speakers: null, max_speakers: null,
  speaker_threshold: 0.3, force_num_speakers: false, vad: true,
  condition_on_previous_text: false, initial_prompt: '', word_timestamps: false,
  processing_profile: 'auto', ollama_device: 'auto', ollama_host: '',
  ollama_fallback_model: 'qwen3:8b', ollama_topic_model: '', ollama_allow_fallback: true,
  ollama_num_ctx: 0, ollama_timeout: 0, ollama_title_timeout: 120,
  ollama_retries: 0, ollama_unload: true, cpu_threads: 0, asr_chunk_seconds: 0,
};

export function hasAdvancedCustomization(options: Partial<JobOptions>, prefs: Partial<Preferences> = {}): boolean {
  return Object.entries(advancedDefaults).some(([key, fallback]) => {
    const value = options[key as keyof JobOptions];
    // “cpu” também é oferecido, e pode ser desfeito, na visualização Simples.
    if (key === 'device' && value === 'cpu') return false;
    return value != null && value !== fallback;
  }) || Boolean(prefs.ollama_think && prefs.ollama_think !== 'off');
}
