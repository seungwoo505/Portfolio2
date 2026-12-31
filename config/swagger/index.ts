const { globSync } = require("node:fs");
const path = require("path");
const swaggerJsdoc = require("swagger-jsdoc");

const { mountSwaggerDocs } = require("./mount");
const { swaggerUiOptions } = require("./options");
const { createSwaggerDefinition } = require("./definition");
const { normalizeServerUrl } = require("./servers");

type SwaggerPort = string | number;
type SwaggerPortOptions = {
    port: SwaggerPort;
};

const root = path.resolve(__dirname, "../..");
const swaggerApis = ["routes/**/*.{ts,js}", "app.{ts,js}"]
    .flatMap(pattern => globSync(pattern, { cwd: root }).sort())
    .map(file => path.join(root, file).replace(/\\/g, "/"));

const createSwaggerSpec = ({ port }: SwaggerPortOptions): object => swaggerJsdoc({
    failOnErrors: true,
    definition: createSwaggerDefinition({ port }),
    apis: swaggerApis
});

module.exports = {
    createSwaggerSpec,
    mountSwaggerDocs,
    normalizeServerUrl,
    swaggerUiOptions
};
