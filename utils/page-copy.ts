// 공개 페이지가 실제로 사용하는 필드만 저장한다. 미지정 필드는 웹 기본값을 따른다.
const required = new Set(`
navSkip navHome navDesktop navMobile navOpen navClose navTheme navDark navLight navFooter
filtersLabel filtersOpen filtersClose filtersSelection filtersCount
filtersSelectedLabel filterAll listSort pageUnit pageNavigation
blogAll blogItem blogUnit blogRange blogFilters
blogSearchLabel blogSortLabel blogTagsLabel blogListLabel blogLoading
projectsAll projectsItem projectsUnit projectsRange projectsFilters
projectsSearchLabel projectsSortLabel projectsTechLabel projectsListLabel projectsLoading
projectsCoverAction tocTitle tocCount tocLabel breadcrumbLabel
blogBodyLabel blogBodyLoading blogDetailLoading projectDetailLoading projectTagsLabel
projectBodyLabel projectBodyLoading homeProfileFailure homeBlogFailure homeProjectsFailure
homeSkillsFailure homePrFailure homeFailure homeLoading homeSkillsAll
homeSkillsCategory skillOther profileAlt newTab prOpen
prMerged prClosed prListLabel prLinkLabel prNewTab
experienceWork experienceEducation experienceVolunteer experienceCertification experienceProject
experienceOther periodCurrent periodEnded contactLength contactDuplicate
contactRateLimit contactSuccessFallback settingsLabel settingsTitle settingsMeta
settingsIntro settingsInfo settingsContact settingsDesign settingsFeatures
settingsUnset settingsOn settingsOff settingsLoadFailure settingsReload
settingsEmpty settingsNote setting_site_title setting_site_description setting_site_logo
setting_favicon setting_meta_keywords setting_meta_author setting_contact_email setting_contact_phone
setting_contact_address setting_contact_form_success_message setting_contact_form_error_message setting_business_hours setting_contact_form_submit_text
setting_contact_form_email_placeholder setting_contact_form_name_placeholder setting_contact_form_subject_placeholder setting_contact_form_message_placeholder setting_contact_description
setting_robots_index setting_robots_follow setting_primary_color setting_secondary_color setting_font_family
setting_dark_mode setting_show_animations setting_posts_per_page setting_projects_per_page setting_enable_comments
setting_enable_blog setting_enable_projects setting_enable_contact_form setting_enable_search setting_rss_item_limit
setting_home_post_limit setting_home_project_limit setting_home_technology_limit setting_blog_tag_limit setting_blog_featured_limit
setting_canonical_scope setting_enable_rss
sortPublished sortCreated sortRegistered sortTitle sortViews sortOrder listApply listPrev listNext
breadcrumbHome viewsLabel registeredLabel readingSuffix tagSelection techSelection listLoading
listConnection listBodyFailure listMoreFailure listFetchFailure aboutExperienceFailure aboutSkillsFailure
aboutInterestsFailure detailWait detailFailed detailHint detailReload detailRetryFailure detailBlogBack
detailProjectBack detailBlogFailure detailProjectFailure detailRetryHint detailMissingHint contactOptional
contactMissingName contactMissingEmail contactMissingMessage contactInvalidEmail contactNetwork
contactFailure contactChecking contactUnavailable contactCheckAgain projectStatus projectOpsStatus
projectOngoing projectCompleted projectPlanned projectPaused projectOperating projectGallery
blogCommentsAuthor blogCommentsBody blogCommentsRequired blogCommentsFailure blogCommentsSending
blogCommentsLoading blogCommentsLoadError blogCommentsMore blogNoResults projectsNoResults listNoMatch
listFilterHint listReset blogEmpty blogEmptyHint projectsEmpty projectsEmptyHint notFoundTitle
notFoundBlog notFoundProject notFoundHint notFoundHome notFoundBlogLink notFoundProjectLink
blogListFailure projectListFailure listRetryHint retryAction bodyFailure homeSettingsFailure aboutFailure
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
rssTitle rssDescription contactLabel contactGuideTitle contactGuide contactReceipt
contactDisabledDescription contactAlternative contactRequired contactHours footerName footerDescription
footerSocial footerAdmin footerCopyright maintenanceLabel maintenanceDescription
`.trim().split(/\s+/));

export const copyFields = [...required, ...optional];

const tokens = new Map<string, string[]>([
    ['filtersSelection', ['count']], ['filtersCount', ['count']], ['filtersSelectedLabel', ['count']],
    ['tocCount', ['count']], ['contactLength', ['limit']],
    ['blogRange', ['count', 'start', 'end']], ['projectsRange', ['count', 'start', 'end']]
]);

export function validCopyField(field: string, value: string) {
    if (!required.has(field)) return optional.has(field);
    if (!value.trim()) return false;
    const expected = tokens.get(field);
    if (!expected) return true;
    for (const key of expected) {
        const token = '{{' + key + '}}';
        if (!value.includes(token)) return false;
        value = value.replace(token, '');
    }
    return !/[{}]/.test(value);
}
