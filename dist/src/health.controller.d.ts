import { PrismaService } from './prisma/prisma.service';
export declare class HealthController {
    private readonly prisma;
    constructor(prisma: PrismaService);
    private identity;
    check(): {
        status: string;
        service: "gym-saas-backend";
        version: string;
        runtimeEnvironment: "DEV" | "HOMOLOG" | "PROD";
        buildSha: string;
        releaseVersion: string;
        timestamp: string;
    };
    live(): {
        status: string;
        service: "gym-saas-backend";
        probe: string;
        runtimeEnvironment: "DEV" | "HOMOLOG" | "PROD";
        buildSha: string;
        timestamp: string;
    };
    ready(): Promise<{
        status: string;
        service: "gym-saas-backend";
        probe: string;
        runtimeEnvironment: "DEV" | "HOMOLOG" | "PROD";
        buildSha: string;
        dependencies: {
            postgres: string;
        };
        timestamp: string;
    }>;
}
