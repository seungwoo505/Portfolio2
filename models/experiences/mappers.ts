const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const normalizeNullableValue = (value) => (value === '' ? null : value);

const normalizeAchievements = (value: unknown): string[] => {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return [];
        }
    }

    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
};

const mapExperience = (experience) => {
    if (!experience) {
        return experience;
    }

    return {
        ...experience,
        company: experience.company_or_institution,
        achievements: normalizeAchievements(experience.achievements)
    };
};

const mapExperienceList = (experiences) => experiences.map(mapExperience);

module.exports = {
    hasOwn,
    mapExperience,
    mapExperienceList,
    normalizeNullableValue
};
export {};
