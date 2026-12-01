import type { CleanMarkdownResult, OpenAIConfig, ProtectedTerms } from './types';

type TextFormat = {
    type: 'json_schema';
    name: string;
    strict: true;
    schema: Record<string, unknown>;
};

type TextRequest = {
    instructions: string;
    input: string;
    maxOutputTokens: number;
    format?: TextFormat;
    signal?: AbortSignal;
};

const endpoint = 'https://api.openai.com/v1/responses';
export const defaultModel = 'gpt-6.2-sol';
const lunaModel = 'gpt-6-luna';

export async function requestOpenAIText(config: OpenAIConfig, options: TextRequest): Promise<string> {
    const { instructions, input, maxOutputTokens, format, signal } = options;
    const { apiKey, model } = config;
    const isSol = model === defaultModel || model.startsWith(`${defaultModel}-`);
    const isLuna = model === lunaModel || model.startsWith(`${lunaModel}-`);
    const reasoningEffort = isSol ? 'high' : isLuna ? 'none' : undefined;
    signal?.throwIfAborted();
    const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model,
            instructions,
            input,
            store: false,
            // The Responses API counts reasoning tokens toward the output limit.
            max_output_tokens: isSol ? Math.max(maxOutputTokens, 2048) : maxOutputTokens,
            ...(reasoningEffort && { reasoning: { effort: reasoningEffort } }),
            ...(format ? { text: { format } } : {})
        }),
        signal
    });
    signal?.throwIfAborted();
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error('OpenAI returned an unsuccessful response');
    }

    const payload = await response.json();
    signal?.throwIfAborted();
    if (typeof payload !== 'object' || payload === null || !('status' in payload) || payload.status !== 'completed'
        || !('output' in payload) || !Array.isArray(payload.output)) {
        throw new Error('OpenAI response did not complete');
    }
    const parts = payload.output.flatMap(item => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content)
        ? item.content : []);
    if (parts.some(part => part?.type === 'refusal')) throw new Error('OpenAI returned a refusal');
    const text = parts.filter(part => part?.type === 'output_text' && typeof part.text === 'string')
        .map(part => part.text).join('').trim();
    if (!text) throw new Error('OpenAI response did not include text');
    return text;
}

export function buildProviderInput({ cleanText, protectedTerms }: CleanMarkdownResult): string {
    const terms = Object.entries(protectedTerms).map(([placeholder, term]) => `- ${placeholder} = ${term}`).join('\n');
    return `보호된 기술명:\n${terms}\n\n텍스트:\n${cleanText}`;
}

export function restoreProtectedTerms(value: string, terms: ProtectedTerms): string {
    return Object.entries(terms).reduce((text, [placeholder, term]) => text.replaceAll(placeholder, () => term), value);
}
