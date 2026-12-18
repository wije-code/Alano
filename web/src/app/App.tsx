import { AuthProvider } from "./AuthProvider";
import { SafetyProvider } from "./SafetyProvider";
import { AccountPage } from "../features/account/AccountPage";
import { PaymentSection } from "../features/account/PaymentSection";
import { ProfileSection } from "../features/account/ProfileSection";
import { FeedHeading, Footer, HelpOptions, Hero, Topbar } from "../features/static/StaticSections";
import { HelpRequestsPanel, RequestHelpSection } from "../features/help-requests/HelpRequests";
import { ActivitySection, CommunityRequestFeed, RequestFeedProvider } from "../features/request-feed/RequestFeed";
import { CompanionshipSection } from "../features/companionship/Companionship";
import { CommunityBoard } from "../features/community/CommunityBoard";
import { useRoute } from "../lib/route";
import { FeedbackWidget } from "../features/feedback/FeedbackWidget";

/** Home follows the Main artboard on the design canvas; log in and sign up live
 *  on their own page at #/account (the Auth artboard). */
export function App() {
  const route = useRoute();
  return (
    <AuthProvider>
      <SafetyProvider>
        <RequestFeedProvider>
          <div className={route === "home" ? "page-shell is-home" : "page-shell"}>
            <Topbar route={route} />
            {route === "account" ? (
              <AccountPage />
            ) : (
              <main id="top">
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
            )}
            <Footer />
            {route === "home" && <FeedbackWidget />}
          </div>
        </RequestFeedProvider>
      </SafetyProvider>
    </AuthProvider>
  );
}
