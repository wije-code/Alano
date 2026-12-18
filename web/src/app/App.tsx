import { AuthProvider } from "./AuthProvider";
import { SafetyProvider } from "./SafetyProvider";
import { AuthSection } from "../features/account/AuthSection";
import { PaymentSection } from "../features/account/PaymentSection";
import { ProfileSection } from "../features/account/ProfileSection";
import { FeedHeading, Footer, HelpOptions, Hero, Topbar } from "../features/static/StaticSections";
import { HelpRequestsPanel, RequestHelpSection } from "../features/help-requests/HelpRequests";
import { ActivitySection, CommunityRequestFeed, RequestFeedProvider } from "../features/request-feed/RequestFeed";
import { CompanionshipSection } from "../features/companionship/Companionship";
import { CommunityBoard } from "../features/community/CommunityBoard";

/** Section order follows the original index.html, except the payment section,
 *  which the design canvas moved to the end of the page. */
export function App() {
  return (
    <AuthProvider>
      <SafetyProvider>
        <RequestFeedProvider>
          <div className="page-shell">
            <Topbar />
            <main id="top">
              <AuthSection />
              <ProfileSection />
              <Hero />
              <section className="feed-section" aria-labelledby="feed-title">
                <FeedHeading />
                <HelpRequestsPanel />
                <CommunityRequestFeed />
              </section>
              <ActivitySection />
              <CompanionshipSection />
              <CommunityBoard />
              <RequestHelpSection />
              <HelpOptions />
              <PaymentSection />
            </main>
            <Footer />
          </div>
        </RequestFeedProvider>
      </SafetyProvider>
    </AuthProvider>
  );
}
