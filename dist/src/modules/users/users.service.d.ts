import { PrismaService } from '../../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { AuthService } from '../auth/auth.service';
import { InviteUserDto } from './dto/invite-user.dto';
export declare class UsersService {
    private prisma;
    private readonly authService;
    private readonly audit;
    constructor(prisma: PrismaService, authService: AuthService);
    create(dto: CreateUserDto, actor: any): Promise<{
        id: string;
        email: string;
        name: string;
    }>;
    invite(dto: InviteUserDto, actor: any): Promise<{
        invitation: {
            accepted: boolean;
            delivery: string;
        };
        id: string;
        email: string;
        name: string;
    }>;
    private findManagedMembership;
    updateMembershipStatus(userId: string, active: boolean, actor: any): Promise<{
        userId: string;
        active: boolean;
        roleName: import(".prisma/client").$Enums.RoleName;
    }>;
    updateMembershipRole(userId: string, roleName: string, actor: any): Promise<{
        userId: string;
        roleName: import(".prisma/client").$Enums.RoleName;
        active: boolean;
    }>;
    findAll(actor: any): Promise<{
        id: string;
        email: string;
        name: string;
        phone: string | null;
        accountActive: boolean;
        createdAt: Date;
        roleName: import(".prisma/client").$Enums.RoleName;
        membershipActive: boolean;
        permissions: string[];
        canManage: boolean;
    }[]>;
}
