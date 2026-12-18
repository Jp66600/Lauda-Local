$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$fixtureDir = Join-Path $PSScriptRoot '../build/run29-media'
New-Item -ItemType Directory -Force $fixtureDir | Out-Null
$voiceNames = @('Microsoft Hazel Desktop', 'Microsoft Zira Desktop', 'Microsoft Susan')
$passages = @(
    'We reviewed the project schedule and agreed to finish the report tomorrow morning. Please send the notes to the team before the next meeting. Everyone should check the final numbers and prepare the remaining questions.',
    'This afternoon we discussed the budget and planned a short demonstration for our customers. The new recording contains several different sentences about work, travel and the weather outside our office.'
)
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    for ($v = 0; $v -lt $voiceNames.Count; $v++) {
        $synth.SelectVoice($voiceNames[$v])
        if ($synth.Voice.Name -ne $voiceNames[$v]) { throw 'Voice selection failed' }
        for ($p = 0; $p -lt $passages.Count; $p++) {
            $synth.SetOutputToWaveFile((Join-Path $fixtureDir "voice-$v-$p.wav"), $format)
            $synth.Speak($passages[$p])
            $synth.SetOutputToNull()
        }
    }
} finally { $synth.Dispose() }
