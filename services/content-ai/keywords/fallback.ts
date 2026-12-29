import { aiDefaults } from '../../../utils/editor-settings';
import type { ContentAiServiceContext } from "../types";

const fallbackKeywords = function (this: ContentAiServiceContext, content: string, maxKeywords: number): string[] {
    const cleanText = this.cleanMarkdown(content);
    const techKeywords = this.extractTechKeywords(cleanText, {});
    const words = this.extractStableWords(cleanText, []);
    const phrases = this.extractPhrases(cleanText, []);

    let allKeywords = [...techKeywords, ...words, ...phrases];
    allKeywords = [...new Set(allKeywords)];
    allKeywords = allKeywords.filter(keyword => this.isValidKeyword(keyword));

    if (allKeywords.length === 0) {
        return this.getDefaultKeywords(cleanText).slice(0, maxKeywords);
    }

    return allKeywords.slice(0, maxKeywords);
};

function extractTechKeywords(this: ContentAiServiceContext, text: string) {
    const { techTerms } = this.settings ?? aiDefaults;
    if (!techTerms.length) return [];
    const terms = new Map(techTerms.map(term => [term.toLowerCase(), term]));
    const alternatives = [...terms.values()].sort((a, b) => b.length - a.length)
        .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    // 기술명 뒤의 한글 조사는 허용하고 더 긴 식별자 안의 부분 일치는 제외한다.
    const pattern = new RegExp('(?<![a-z0-9_.+#-])(?:' + alternatives + ')(?![a-z0-9_+#-]|\\.[a-z0-9])', 'gi');
    const matches = text.match(pattern) ?? [];
    return [...new Set(matches.map(match => terms.get(match.toLowerCase()) ?? match))];
}

const extractStableWords = (text: string, _options?: unknown): string[] => text.match(/[가-힣A-Za-z]{3,}/g) || [];

const extractPhrases = (text: string, _options?: unknown): string[] => {
    const words = text.match(/[가-힣A-Za-z\s]{6,20}/g) || [];
    return words.filter(phrase => phrase.trim().split(' ').length <= 3).slice(0, 3);
};

const isValidKeyword = (keyword: string): boolean => Boolean(keyword && keyword.length >= 2 && keyword.length <= 20);

function getDefaultKeywords(this: ContentAiServiceContext) {
    return (this.settings ?? aiDefaults).fallbackKeywords;
}

module.exports = {
    extractPhrases,
    extractStableWords,
    extractTechKeywords,
    fallbackKeywords,
    getDefaultKeywords,
    isValidKeyword
};
