import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { StudentsService } from './students.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { AcceptStudentInviteDto } from './dto/accept-student-invite.dto';
import { UpdateConsentsDto } from './dto/update-consents.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('students')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudentsController {
  constructor(private studentsService: StudentsService) {}

  private requireGym(user: any): string {
    if (!user) throw new ForbiddenException('Tenant ativo obrigatório');
    const gymId = user.activeGymId ?? user.gymId;
    if (typeof gymId !== 'string' || !gymId.trim()) throw new ForbiddenException('Tenant ativo obrigatório');
    return gymId;
  }

  private canReadCpf(user: any) {
    return Array.isArray(user.roles) && user.roles.some((role: string) => ['OWNER', 'MANAGER', 'RECEPTION'].includes(role));
  }

  @Post()
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION')
  create(@Body() dto: CreateStudentDto, @CurrentUser() user: any) {
    return this.studentsService.create(
      dto,
      this.requireGym(user),
      user.id,
    );
  }

  @Get()
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER')
  findAll(@CurrentUser() user: any, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    const gymId = this.requireGym(user);
    const canReadCpf = this.canReadCpf(user);
    if (limit !== undefined || cursor !== undefined) return this.studentsService.findPage(gymId, canReadCpf, { limit, cursor });
    return this.studentsService.findAll(gymId, canReadCpf);
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER')
  findOne(@Param('id') id: string, @CurrentUser() user: any) {
    return this.studentsService.findOne(
      id,
      this.requireGym(user),
      this.canReadCpf(user),
    );
  }

  // The student owns the report; staff only reads it inside the authenticated gym.
  @Get(':id/workout-executions')
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER')
  getWorkoutExecutions(@Param('id') id: string, @CurrentUser() user: any) {
    return this.studentsService.getWorkoutExecutions(
      id, this.requireGym(user),
    );
  }

  @Post(':id/access-invite')
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION')
  reissueAccessInvite(@Param('id') id: string, @CurrentUser() user: any) {
    return this.studentsService.reissueAccessInvite(id, this.requireGym(user), user.id);
  }

  @Patch(':id/consents')
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION')
  updateConsents(
    @Param('id') id: string,
    @Body() dto: UpdateConsentsDto,
    @CurrentUser() user: any,
  ) {
    return this.studentsService.updateConsents(
      id,
      dto,
      this.requireGym(user),
      user.id,
    );
  }
}

@Controller('student-onboarding')
export class StudentOnboardingController {
  constructor(private studentsService: StudentsService) {}

  @Post('accept-invite')
  acceptInvite(@Body() dto: AcceptStudentInviteDto) {
    return this.studentsService.acceptInvite(dto);
  }
}
