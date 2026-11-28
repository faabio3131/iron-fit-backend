import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateMembershipStatusDto } from './dto/update-membership-status.dto';
import { UpdateMembershipRoleDto } from './dto/update-membership-role.dto';
export declare class UsersController {
    private usersService;
    constructor(usersService: UsersService);
    create(dto: CreateUserDto, user: any): Promise<{
        id: string;
        email: string;
        name: string;
    }>;
    invite(dto: InviteUserDto, user: any): Promise<{
        invitation: {
            accepted: boolean;
            delivery: string;
        };
        id: string;
        email: string;
        name: string;
    }>;
    updateMembershipStatus(userId: string, dto: UpdateMembershipStatusDto, user: any): Promise<{
        userId: string;
        active: boolean;
        roleName: import(".prisma/client").$Enums.RoleName;
    }>;
    updateMembershipRole(userId: string, dto: UpdateMembershipRoleDto, user: any): Promise<{
        userId: string;
        roleName: import(".prisma/client").$Enums.RoleName;
        active: boolean;
    }>;
    findAll(user: any): Promise<{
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
