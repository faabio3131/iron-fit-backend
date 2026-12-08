import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ExercisesService } from './exercises.service';
import { CreateExerciseDto } from './dto/create-exercise.dto';
import { ExerciseQueryDto } from './dto/exercise-query.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { ExerciseCatalogActor } from './exercises.service';

@Controller('exercises')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ExercisesController {
  constructor(private exercisesService: ExercisesService) {}

  @Post()
  @Roles('SUPER_ADMIN')
  @UseGuards(StepUpGuard)
  create(@Body() dto: CreateExerciseDto, @CurrentUser() user: ExerciseCatalogActor) {
    return this.exercisesService.create(dto, user);
  }

  @Get()
  @Roles('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER', 'RECEPTION')
  findAll(@Query() query: ExerciseQueryDto, @CurrentUser() user: ExerciseCatalogActor) {
    return this.exercisesService.findAll(query, user);
  }
}
