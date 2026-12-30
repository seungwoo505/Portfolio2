// 공개 페이지가 실제로 사용하는 필드만 저장한다. 미지정 필드는 웹 기본값을 따른다.
const required = new Set(`
siteName headerName heroProject heroAbout heroGithub heroContributions heroContact homeProjectsTitle
homePrTitle homeSkillsTitle homeBlogTitle homeContactTitle aboutTitle aboutStory aboutExperience
aboutSkills aboutInterests projectsTitle projectPeriod blogTitle projectAction projectLink projectSource
projectDemo projectRepository projectIntroTitle blogCommentsTitle blogCommentsSubmit blogCommentsNotice
contactName contactEmail contactSubject contactMessage contactPhone contactAddress contactPending
contactSent contactRetry blogFeatured blogMetaTitle contactTitle contactForm contactDisabled contactAbout
readPost maintenanceTitle
`.trim().split(/\s+/));

const optional = new Set(`
brandName brandHeading brandStory brandLink heroName heroRole heroDescription heroPrimaryLabel
heroSecondaryLabel heroPrimaryUrl heroSecondaryUrl homeProjectsDescription homeProjectsLink
homePrDescription homePrLink homeSkillsDescription homeSkillsLink homeBlogDescription homeBlogLink
homeContactDescription homeContactLink homeContactUrl aboutTechnical aboutPersonal aboutResume
aboutContactTitle aboutContactDescription aboutContactLink aboutContactUrl aboutProjectsLink projectsIntro
projectsSearch projectsMeta projectsContactLabel projectsContactTitle projectsContactDescription
projectsContactLink projectsContactUrl projectsGithub projectFeatured projectBack projectRelated blogBack
blogRelated blogIntro blogSearch blogMeta blogCommentsGuide blogCommentsPlaceholder blogCommentsEmpty
rssDescription contactLabel contactGuideTitle contactGuide contactReceipt contactDisabledDescription
contactAlternative contactRequired contactHours footerName footerDescription footerSocial footerAdmin
footerCopyright maintenanceLabel maintenanceDescription
`.trim().split(/\s+/));

export function validCopyField(field: string, value: string) {
    return required.has(field) ? Boolean(value.trim()) : optional.has(field);
}
