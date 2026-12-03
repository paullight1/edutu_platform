import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { CurrentUser, Public, AdminGuard } from "../auth";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import {
  CreateEventSchema,
  JoinEventSchema,
  UpdateEventSchema,
  type CreateEventDto,
  type JoinEventDto,
  type UpdateEventDto,
} from "./event.dto";
import { EventsService } from "./events.service";
import type { Event } from "../db/schema";

function publicEvent(event: Event) {
  const {
    id,
    slug,
    title,
    summary,
    description,
    startsAt,
    endsAt,
    timezone,
    location,
    isOnline,
    ctaLabel,
    ctaUrl,
    imageUrl,
    status,
    audience,
    capacity,
    createdAt,
    updatedAt,
  } = event;
  return {
    id,
    slug,
    title,
    summary,
    description,
    startsAt,
    endsAt,
    timezone,
    location,
    isOnline,
    ctaLabel,
    ctaUrl,
    imageUrl,
    status,
    audience,
    capacity,
    createdAt,
    updatedAt,
  };
}

@Controller("events")
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  @Public()
  async findAll(
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("search") search?: string,
    @Query("view") view?: string,
    @Query("upcoming") upcoming?: string,
  ) {
    const rows = await this.eventsService.findAll({
      limit,
      offset,
      status: "published",
      ...(upcoming === "true" ? { publicUpcoming: true } : {}),
      search,
    });
    if (view === "summary") {
      return rows.map(
        ({ id, slug, title, summary, startsAt, location, isOnline }) => ({
          id,
          slug,
          title,
          summary: summary?.slice(0, 280) ?? null,
          startsAt,
          location,
          isOnline,
        }),
      );
    }
    return rows.map(publicEvent);
  }

  @Get("admin/list")
  @UseGuards(AdminGuard)
  findAdminList(
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Query("status") status?: string,
    @Query("search") search?: string,
  ) {
    return this.eventsService.findAdminList({ limit, offset, status, search });
  }

  @Post("admin")
  @UseGuards(AdminGuard)
  create(
    @Body(new ZodValidationPipe(CreateEventSchema)) body: CreateEventDto,
    @CurrentUser("id") userId?: string,
  ) {
    return this.eventsService.create(body, userId);
  }

  @Patch("admin/:id")
  @UseGuards(AdminGuard)
  update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateEventSchema)) body: UpdateEventDto,
  ) {
    return this.eventsService.update(id, body);
  }

  @Delete("admin/:id")
  @UseGuards(AdminGuard)
  archive(@Param("id") id: string) {
    return this.eventsService.archive(id);
  }

  @Get(":slugOrId")
  @Public()
  async findOne(@Param("slugOrId") slugOrId: string) {
    return publicEvent(await this.eventsService.findOnePublic(slugOrId));
  }

  @Post(":slugOrId/join")
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async join(
    @Param("slugOrId") slugOrId: string,
    @Body(new ZodValidationPipe(JoinEventSchema)) body: JoinEventDto,
  ) {
    const { success, ctaUrl } = await this.eventsService.join(slugOrId, {
      email: body.email,
      name: body.name,
      userId: undefined,
      source: body.source,
      metadata: {},
    });
    return { success, ctaUrl };
  }
}
