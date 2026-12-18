import { AuthProvider } from "./AuthProvider";
import { SafetyProvider } from "./SafetyProvider";
import { AccountPage } from "../features/account/AccountPage";
import { PaymentSection } from "../features/account/PaymentSection";
import { Footer, HelpOptions, Hero, Topbar } from "../features/static/StaticSections";
import { HelpRequestsPanel, RequestHelpSection } from "../features/help-requests/HelpRequests";
import { ActivitySection, CommunityRequestFeed, RequestFeedProvider } from "../features/request-feed/RequestFeed";
import { CompanionshipSection } from "../features/companionship/Companionship";
import { CommunityBoard } from "../features/community/CommunityBoard";
import { useRoute } from "../lib/route";

/** Section order follows the home redesign on the design canvas. Log in, sign up
 *  and the profile editor live on their own page at #/account. */
export function App() {
  const route = useRoute();
  return (
    <AuthProvider>
      <SafetyProvider>
        <RequestFeedProvider>
          <div className="page-shell">
            <Topbar route={route} />
            {route === "account" ? (
              <AccountPage />
            ) : (
              <main id="top">
                <Hero />
                <HelpOptions />
                <HelpRequestsPanel browse={<CommunityRequestFeed />} />
                <ActivitySection />
                <CompanionshipSection />
                <CommunityBoard />
                <RequestHelpSection />
                <PaymentSection />
              </main>
            )}
            <Footer />
          </div>
        </RequestFeedProvider>
      </SafetyProvider>
    </AuthProvider>
  );
}
