import { prepareContent } from '../uploads/managed';
import type { Request } from 'express';
const { validateProjectFields } = require('./payload');

type ProjectPayload = Record<string, unknown>;

type ProjectRouteError = {
    statusCode: number;
    message: string;
};

type ProjectUpdateParseResult = {
    error: ProjectRouteError;
} | {
    projectSlug: string;
    sanitizedData: ProjectPayload;
};

type ProjectUpdateResult = {
    notFound: true;
} | {
    error: string;
} | {
    project: unknown;
};

const {
    CacheUtils,
    Projects,
    buildErrorLog,
    getPlainBody,
    hasInvalidProvidedStringFields,
    logger,
    normalizeProjectContentFields,
    parseSlugParam,
    trimStringFields
} = require('./common');

const parseProjectUpdateRequest = (req: Request): ProjectUpdateParseResult => {
    const projectSlug = parseSlugParam(req.params.slug);
    if (!projectSlug) {
        return {
            error: {
                statusCode: 400,
                message: '유효한 slug가 필요합니다.'
            }
        };
    }

    const body = trimStringFields(getPlainBody(req), ['title', 'description']);
    const error = validateProjectFields(body);
    if (error) return { error: { statusCode: 400, message: error } };

    if (Object.keys(body).length === 0) {
        return {
            error: {
                statusCode: 400,
                message: '수정할 프로젝트 정보가 필요합니다.'
            }
        };
    }

    const hasProjectDescription = [
        body.description,
        body.excerpt,
        body.meta_description,
        body.content_text,
        body.content
    ].some((value) => typeof value === 'string' && value.trim());
    const hasInvalidTitle = hasInvalidProvidedStringFields(body, ['title']);
    const hasInvalidDescription = hasInvalidProvidedStringFields(body, ['description']);

    if (hasInvalidTitle || (hasInvalidDescription && !hasProjectDescription)) {
        return {
            error: {
                statusCode: 400,
                message: '제목과 설명은 비어 있을 수 없습니다.'
            }
        };
    }

    const sanitizedData = normalizeProjectContentFields(body, { partial: true });

    return {
        projectSlug,
        sanitizedData
    };
};

const updateProjectBySlug = async (
    projectSlug: string,
    sanitizedData: ProjectPayload,
    req: Request
): Promise<ProjectUpdateResult> => {
    const existingProject = await Projects.getBySlug(projectSlug);

    if (!existingProject) {
        return {
            notFound: true
        };
    }

    try {
        const saved = await prepareContent(req, req.res, 'project', sanitizedData);
        if (!saved) return { error: '요청이 만료되었습니다.' };
        const updatedProject = await Projects.update(existingProject.id, saved);
        CacheUtils.invalidateResources('projects', 'tags');

        return {
            project: updatedProject
        };
    } catch (updateError) {
        if (updateError.code === 'INVALID_MEDIA') throw updateError;
        if (updateError.code === 'INVALID_PROJECT_DATES') return { error: updateError.message };
        logger.error('프로젝트 업데이트 실패', buildErrorLog(updateError, req));
        throw updateError;
    }
};

module.exports = {
    parseProjectUpdateRequest,
    updateProjectBySlug
};

export {};
