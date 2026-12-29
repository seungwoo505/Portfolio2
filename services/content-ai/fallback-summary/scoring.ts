import { aiDefaults } from '../../../utils/editor-settings';
import type { ContentAiServiceContext } from "../types";

const calculateSentenceScore = (sentence: string, keywords: string[], isFirst: boolean): number => {
    let score = 0;

    keywords.forEach(keyword => {
        if (sentence.includes(keyword)) score += 2;
    });

    if (sentence.length >= 20 && sentence.length <= 80) score += 1;
    if (/\d/.test(sentence)) score += 1;
    if (isFirst) score += 1;

    return score;
};

function prioritizeSentences(this: ContentAiServiceContext, sentences: string[]): string[] {
    const { priorityKeywords, techTerms } = this.settings ?? aiDefaults;
    const keywords = [...new Set([...priorityKeywords, ...techTerms])];
    return sentences
        .map((sentence, index) => ({
            text: sentence,
            score: calculateSentenceScore(
                sentence,
                keywords,
                index === 0
            )
        }))
        .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return Math.abs(a.text.length - 50) - Math.abs(b.text.length - 50);
        })
        .map(item => item.text);
}

function summarizeMultipleSentences(this: ContentAiServiceContext, sentences: string[], maxLength: number): string {
    const prioritized = this.prioritizeSentences(sentences);
    let summary = '';

    for (const sentence of prioritized) {
        const candidate = summary ? `${summary} 또한 ${sentence}` : sentence;
        const punctuationLength = /[.!?]$/.test(candidate) ? 0 : 1;
        if (candidate.length + punctuationLength <= maxLength) {
            summary = candidate;
        }
    }

    return this.formatSingleSentence(summary || prioritized[0] || '', maxLength);
}

module.exports = {
    calculateSentenceScore,
    prioritizeSentences,
    summarizeMultipleSentences
};
