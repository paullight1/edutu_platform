import { WhatsAppApplicationUpdates } from "./whatsapp-application-updates.service";
import { VoiceModule } from "../voice/voice.module";
import { ScheduledRemindersService } from "../messaging/scheduled-reminders.service";
import { ChatAutoApplyService } from "../messaging/chat-auto-apply.service";
import { WhatsAppCallingService } from "./whatsapp-calling.service";
import { TelegramConfig } from "../telegram/telegram-config";
import { TelegramController } from "../telegram/telegram.controller";
import { MessagingChannels } from "../messaging/messaging-channels";
import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { ChatModule } from "../chat/chat.module";
import { CommunitiesModule } from "../communities/communities.module";
import { CreatorModule } from "../creator/creator.module";
import { CvModule } from "../cv/cv.module";
import { DocumentsModule } from "../documents/documents.module";
import { EventsModule } from "../events/events.module";
import { FlashcardsModule } from "../flashcards/flashcards.module";
import { GoalsModule } from "../goals/goals.module";
import { MeModule } from "../me/me.module";
import { MonetizationModule } from "../monetization/monetization.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OpportunitiesModule } from "../opportunities/opportunities.module";
import { ProfileModule } from "../profile/profile.module";
import { QuizModule } from "../quiz/quiz.module";
import { RoadmapsModule } from "../roadmaps/roadmaps.module";
import { UploadsModule } from "../uploads/uploads.module";
import { WhatsAppAccountService } from "./whatsapp-account.service";
import { WhatsAppCommunityService } from "./whatsapp-community.service";
import { WhatsAppConfig } from "./whatsapp-config";
import { WhatsAppEventsService } from "./whatsapp-events.service";
import { WhatsAppMarketplaceService } from "./whatsapp-marketplace.service";
import { WhatsAppController } from "./whatsapp.controller";
import { WhatsAppPlanningService } from "./whatsapp-planning.service";
import { WhatsAppRemindersService } from "./whatsapp-reminders.service";
import { WhatsAppStore } from "./whatsapp-store";
import { WhatsAppStudyService } from "./whatsapp-study.service";
import { WhatsAppTurnService } from "./whatsapp-turn.service";
import { WhatsAppVoiceService } from "./whatsapp-voice.service";
import { WhatsAppWorker } from "./whatsapp-worker";

@Module({
  imports: [
    VoiceModule,
    BillingModule,
    ChatModule,
    CommunitiesModule,
    CreatorModule,
    CvModule,
    DocumentsModule,
    EventsModule,
    FlashcardsModule,
    GoalsModule,
    MeModule,
    MonetizationModule,
    NotificationsModule,
    OpportunitiesModule,
    ProfileModule,
    QuizModule,
    RoadmapsModule,
    UploadsModule,
  ],
  controllers: [WhatsAppController, TelegramController],
  providers: [
    WhatsAppApplicationUpdates,
    MessagingChannels,
    ScheduledRemindersService,
    ChatAutoApplyService,
    WhatsAppCallingService,
    TelegramConfig,
    WhatsAppAccountService,
    WhatsAppCommunityService,
    WhatsAppConfig,
    WhatsAppEventsService,
    WhatsAppMarketplaceService,
    WhatsAppPlanningService,
    WhatsAppRemindersService,
    WhatsAppStore,
    WhatsAppStudyService,
    WhatsAppTurnService,
    WhatsAppVoiceService,
    WhatsAppWorker,
  ],
})
export class WhatsAppModule {}
