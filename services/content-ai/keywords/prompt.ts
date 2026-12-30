import { aiDefaults } from '../../../utils/editor-settings';

export const keywordInstructions = (maxKeywords: number, prompt = aiDefaults.keywordPrompt) =>
    `${prompt}\n키워드는 ${maxKeywords}개 이하로 추출하세요.`;
