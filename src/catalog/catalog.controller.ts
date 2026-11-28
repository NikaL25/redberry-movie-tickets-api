import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { OptionalJwtAuthGuard } from '../common/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('filter-options')
  async filterOptions() { return { data: await this.catalog.filterOptions() }; }

  @Get('movies/featured')
  @UseGuards(OptionalJwtAuthGuard)
  async featured(@CurrentUser() user?: AuthenticatedUser) { return { data: await this.catalog.featured(user?.id) }; }

  @Get('movies/now-playing')
  @UseGuards(OptionalJwtAuthGuard)
  async nowPlaying(@Query('limit') limit: string | undefined, @CurrentUser() user?: AuthenticatedUser) {
    return { data: await this.catalog.nowPlaying(limit ? Number(limit) : undefined, user?.id) };
  }

  @Get('movies/coming-soon')
  @UseGuards(OptionalJwtAuthGuard)
  async comingSoon(@Query('limit') limit: string | undefined, @CurrentUser() user?: AuthenticatedUser) {
    return { data: await this.catalog.comingSoon(limit ? Number(limit) : undefined, user?.id) };
  }

  @Get('search')
  @UseGuards(OptionalJwtAuthGuard)
  async search(@Query('q') query: string | undefined, @CurrentUser() user?: AuthenticatedUser) {
    return { data: await this.catalog.search(query, user?.id) };
  }

  @Get('movies/:slug/sessions')
  async movieSessions(@Param('slug') slug: string, @Query('date') date?: string) {
    return { data: await this.catalog.movieSessions(slug, date) };
  }

  @Get('movies/:slug')
  @UseGuards(OptionalJwtAuthGuard)
  async movie(@Param('slug') slug: string, @CurrentUser() user?: AuthenticatedUser) {
    return { data: await this.catalog.movie(slug, user?.id) };
  }
}
