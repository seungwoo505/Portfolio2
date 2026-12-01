const preprocessContent = (content: string): string => (
    content.replace(/__([^_]+)__/g, '$1 프로젝트')
);

module.exports = {
    preprocessContent
};
