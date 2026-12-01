import type { ContentAiServiceContext, OpenAIConfig } from './types';
import { defaultModel } from './openai';

const fallbackSummaryMethods = require('./fallback-summary');
const keywordMethods = require('./keywords');
const markdownMethods = require('./markdown');
const summaryMethods = require('./summary');

class ContentAiService {
    provider?: OpenAIConfig;

    constructor() {
        const apiKey = process.env.OPENAI_API_KEY?.trim();
        if (apiKey) this.provider = { apiKey, model: process.env.OPENAI_MODEL?.trim() || defaultModel };
    }
}

interface ContentAiService extends ContentAiServiceContext {}

Object.assign(ContentAiService.prototype, markdownMethods, summaryMethods, fallbackSummaryMethods, keywordMethods);

module.exports = new ContentAiService();
