import { StudentsService } from './students.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { AcceptStudentInviteDto } from './dto/accept-student-invite.dto';
import { UpdateConsentsDto } from './dto/update-consents.dto';
export declare class StudentsController {
    private studentsService;
    constructor(studentsService: StudentsService);
    private canReadCpf;
    create(dto: CreateStudentDto, user: any): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
        onboarding: {
            required: boolean;
            token: never;
            expiresAt: null;
        } | {
            required: boolean;
            token?: undefined;
            expiresAt?: undefined;
        };
    }>;
    findAll(user: any): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        cpf: string | null;
        photoUrl: string | null;
        birthDate: Date | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
    }[]>;
    findOne(id: string, user: any): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        cpf: string | null;
        photoUrl: string | null;
        birthDate: Date | null;
        gender: string | null;
        goal: string | null;
        level: string | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
        consentHealth: boolean;
        consentComm: boolean;
        consentBiometry: boolean;
    }>;
    getWorkoutExecutions(id: string, user: any): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        source: string;
        sessionName: string;
        workoutGoal: string | null;
        completedSets: number;
        completedAt: Date;
    }[]>;
    reissueAccessInvite(id: string, user: any): Promise<{
        required: boolean;
        token: string;
        expiresAt: Date;
    }>;
    updateConsents(id: string, dto: UpdateConsentsDto, user: any): Promise<{
        id: string;
        consentHealth: boolean;
        consentComm: boolean;
        consentBiometry: boolean;
    }>;
}
export declare class StudentOnboardingController {
    private studentsService;
    constructor(studentsService: StudentsService);
    acceptInvite(dto: AcceptStudentInviteDto): Promise<{
        activated: boolean;
        userId: string;
    }>;
}
