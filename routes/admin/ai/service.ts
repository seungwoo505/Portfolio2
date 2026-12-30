import { aiDefaults, readAiSettings } from '../../../utils/editor-settings';
import type { ContentAiServiceContext } from '../../../services/content-ai/types';

const service = require('../../../services/content-ai');
const SiteSettings = require('../../../models/site-settings');

// 요청마다 별도 설정을 사용해 동시에 실행 중인 다른 요약의 모델과 사전을 바꾸지 않는다.
async function configuredService(techTags: string[] = []): Promise<ContentAiServiceContext> {
    const stored = await SiteSettings.getValue('ai_settings');
    const settings = readAiSettings(stored) ?? aiDefaults;
    const current = Object.create(service);
    current.settings = techTags.length
        ? { ...settings, techTerms: [...new Set([...settings.techTerms, ...techTags])] }
        : settings;
    if (service.provider && settings.model) current.provider = { ...service.provider, model: settings.model };
    return current;
}

module.exports = { configuredService };
