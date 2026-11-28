"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const helmet_1 = require("helmet");
const app_module_1 = require("./app.module");
const production_exception_filter_1 = require("./common/filters/production-exception.filter");
const runtime_environment_1 = require("./config/runtime-environment");
function resolveCorsOrigins() {
    const configured = (process.env.CORS_ORIGINS ?? '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    if (process.env.NODE_ENV === 'production' && configured.length === 0) {
        throw new Error('CORS_ORIGINS obrigatório em produção');
    }
    return configured.length > 0
        ? configured
        : ['http://localhost:3000', 'http://localhost:5173'];
}
function resolveTrustProxyHops() {
    const raw = (process.env.TRUST_PROXY_HOPS ?? '0').trim();
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > 10) {
        throw new Error('TRUST_PROXY_HOPS deve ser inteiro entre 0 e 10');
    }
    return value;
}
async function bootstrap() {
    const runtimeIdentity = (0, runtime_environment_1.assertRuntimeStartupConfiguration)();
    const app = await core_1.NestFactory.create(app_module_1.AppModule, {
        bodyParser: false,
        rawBody: true,
    });
    const trustProxyHops = resolveTrustProxyHops();
    if (trustProxyHops > 0)
        app.set('trust proxy', trustProxyHops);
    app.enableShutdownHooks();
    app.setGlobalPrefix('api/v1');
    app.use((0, helmet_1.default)());
    app.useBodyParser('json', { limit: '1mb' });
    app.useBodyParser('urlencoded', { limit: '256kb', extended: true });
    const allowedOrigins = new Set(resolveCorsOrigins());
    app.enableCors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.has(origin)) {
                callback(null, true);
                return;
            }
            callback(new common_1.ForbiddenException('Origin not allowed by CORS'), false);
        },
        credentials: true,
        methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
        maxAge: 600,
    });
    app.useGlobalPipes(new common_1.ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
    }));
    if (process.env.NODE_ENV === 'production') {
        app.useGlobalFilters(new production_exception_filter_1.ProductionExceptionFilter());
    }
    const port = process.env.PORT || 3333;
    await app.listen(port, '0.0.0.0');
    new common_1.Logger('Bootstrap').log(JSON.stringify({
        event: 'service_started',
        service: 'gym-saas-backend',
        port: Number(port),
        environment: runtimeIdentity.nodeEnvironment,
        runtimeEnvironment: runtimeIdentity.runtimeEnvironment,
        buildSha: runtimeIdentity.buildSha,
        releaseVersion: runtimeIdentity.releaseVersion,
    }));
}
bootstrap();
//# sourceMappingURL=main.js.map