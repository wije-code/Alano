import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { errorMessage } from "../../lib/events";
import { getVerifiedUser, useUserId } from "../../app/AuthProvider";

const profileColumns = "id, display_name, avatar_url, bio";
type Profile = { id: string; display_name: string | null; avatar_url: string | null; bio: string | null };

function fetchOwnProfile(userId: string) {
  return supabase.from("profiles").select(profileColumns).eq("id", userId).maybeSingle<Profile>();
}

/** The signed-in user's profile. Loads (creating the row if missing) per account. */
export function ProfileSection() {
  const userId = useUserId();
  const [feedback, setFeedback] = useState({ message: "", isError: false });
  const [loaded, setLoaded] = useState(false);
  const [showRetry, setShowRetry] = useState(false);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [bio, setBio] = useState("");
  const version = useRef(0);

  const fill = (profile: Profile) => {
    setDisplayName(profile.display_name || "");
    setAvatarUrl(profile.avatar_url || "");
    setBio(profile.bio || "");
  };

  const load = useCallback(async (ownerId: string) => {
    const requestVersion = ++version.current;
    const isCurrent = () => requestVersion === version.current;
    setLoaded(false);
    setShowRetry(false);
    setDisplayName(""); setAvatarUrl(""); setBio("");
    setFeedback({ message: "Loading your profile…", isError: false });
    try {
      const { data: existing, error: loadError } = await fetchOwnProfile(ownerId);
      if (!isCurrent()) return;
      if (loadError) throw loadError;
      let profile = existing;
      let wasCreated = false;
      if (!profile) {
        const { data: created, error: createError } = await supabase
          .from("profiles").insert({ id: ownerId }).select(profileColumns).single<Profile>();
        if (createError) {
          if (createError.code !== "23505") throw createError;
          const { data: concurrent, error: reloadError } = await fetchOwnProfile(ownerId);
          if (reloadError) throw reloadError;
          if (!concurrent) throw createError;
          profile = concurrent;
        } else {
          if (!created) throw new Error("The profile was not returned after creation.");
          profile = created;
          wasCreated = true;
        }
      }
      if (!isCurrent()) return;
      fill(profile);
      setLoaded(true);
      setFeedback({ message: wasCreated ? "Your profile is ready to edit." : "Your profile is loaded.", isError: false });
    } catch (error) {
      if (!isCurrent()) return;
      setShowRetry(true);
      setFeedback({ message: "We couldn’t load your profile. " + errorMessage(error, "Please try again."), isError: true });
    }
  }, []);

  useEffect(() => {
    version.current += 1;
    setSaving(false);
    if (userId) void load(userId);
    else {
      setLoaded(false);
      setShowRetry(false);
      setFeedback({ message: "Sign in to view and edit your profile.", isError: false });
    }
  }, [userId, load]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!userId || !loaded) return;
    const ownerId = userId;
    const requestVersion = version.current;
    const isCurrent = () => requestVersion === version.current;
    setSaving(true);
    setFeedback({ message: "Saving your profile…", isError: false });
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== ownerId) return;
      const { data: updated, error } = await supabase
        .from("profiles")
        .update({ display_name: displayName.trim() || null, avatar_url: avatarUrl.trim() || null, bio: bio.trim() || null })
        .eq("id", ownerId)
        .select(profileColumns)
        .maybeSingle<Profile>();
      if (error) throw error;
      if (!updated) throw new Error("No profile row was updated. Please reload and try again.");
      if (!isCurrent()) return;
      fill(updated);
      setFeedback({ message: "Your profile was saved.", isError: false });
    } catch (error) {
      if (isCurrent()) setFeedback({ message: "We couldn’t save your profile. " + errorMessage(error, "Please try again."), isError: true });
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  return (
    <section className="profile-section" id="profile-section" aria-labelledby="profile-section-title" hidden={!userId}>
      <h2 id="profile-section-title">Your profile</h2>
      <p className="profile-section-intro">This profile belongs to your signed-in account.</p>
      <p className={"profile-feedback" + (feedback.isError ? " is-error" : "")} id="profile-feedback" role="status" aria-live="polite">{feedback.message}</p>
      <form className="request-panel" id="profile-form" hidden={!loaded} onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor="profile-display-name">Display name</label>
          <input id="profile-display-name" name="display_name" type="text" autoComplete="nickname"
            value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="profile-avatar-url">Avatar URL</label>
          <input id="profile-avatar-url" name="avatar_url" type="url" inputMode="url" placeholder="https://example.com/avatar.jpg"
            value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="profile-bio">About you</label>
          <textarea id="profile-bio" name="bio" placeholder="Add a short introduction…" value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        <div className="form-actions">
          <button className="button button-primary" id="profile-save" type="submit" disabled={saving}>Save profile</button>
        </div>
      </form>
      <div className="form-actions">
        <button className="button button-secondary" id="profile-retry" type="button" hidden={!showRetry}
          onClick={() => userId && void load(userId)}>Retry loading profile</button>
      </div>
    </section>
  );
}
