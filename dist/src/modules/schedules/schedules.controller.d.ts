import { SchedulesService } from './schedules.service';
import { CreateScheduleSlotDto } from './dto/create-schedule-slot.dto';
import { BookStudentDto } from './dto/book-student.dto';
export declare class SchedulesController {
    private schedulesService;
    constructor(schedulesService: SchedulesService);
    createSlot(dto: CreateScheduleSlotDto, user: any): Promise<{
        id: string;
        active: boolean;
        gymId: string;
        weekday: number;
        startTime: string;
        endTime: string;
        capacity: number;
    }>;
    findAllSlots(user: any, requestedGymId?: string): Promise<{
        id: string;
        active: boolean;
        gymId: string;
        weekday: number;
        startTime: string;
        endTime: string;
        capacity: number;
    }[]>;
    findAllSchedules(user: any, from?: string, to?: string, status?: string, studentId?: string, requestedGymId?: string): Promise<({
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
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
        };
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    })[]>;
    findByStudent(studentId: string, user: any, requestedGymId?: string): Promise<({
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    })[]>;
    book(dto: BookStudentDto, user: any, requestedGymId?: string): Promise<{
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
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
        };
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    }>;
    checkIn(id: string, user: any, requestedGymId?: string): Promise<{
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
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
        };
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    }>;
}
