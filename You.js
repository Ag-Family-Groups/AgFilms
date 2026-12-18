import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth,
  getIdToken,
  onAuthStateChanged,
  signOut,
  updateEmail,
  updatePassword,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-storage.js";

const profileStatus = document.getElementById("profileStatus");
const signedOutView = document.getElementById("signedOutView");
const signedInView = document.getElementById("signedInView");
const profileError = document.getElementById("profileError");
const settingsStatus = document.getElementById("settingsStatus");
const profileActionStatus = document.getElementById("profileActionStatus");
const settingsDialog = document.getElementById("settingsDialog");
const openSettingsButton = document.getElementById("openSettingsButton");
const closeSettingsButton = document.getElementById("closeSettingsButton");
const signOutButton = document.getElementById("signOutButton");
const profileEditForm = document.getElementById("profileEditForm");
const profileNameInput = document.getElementById("profileNameInput");
const profilePhotoForm = document.getElementById("profilePhotoForm");
const profilePhotoInput = document.getElementById("profilePhotoInput");
const saveProfileButton = document.getElementById("saveProfileButton");
const uploadPhotoButton = document.getElementById("uploadPhotoButton");
const emailForm = document.getElementById("emailForm");
const changeEmailButton = document.getElementById("changeEmailButton");
const passwordForm = document.getElementById("passwordForm");
const changePasswordButton = document.getElementById("changePasswordButton");
const themeSelect = document.getElementById("themeSelect");
const profileSyncFailed = new URLSearchParams(location.search).get("profile-sync") === "failed";
let profileLoadSequence = 0;

openSettingsButton.addEventListener("click", () => {
  if (!settingsDialog.open) settingsDialog.showModal();
});

closeSettingsButton.addEventListener("click", () => {
  settingsDialog.close();
});

settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

settingsDialog.addEventListener("close", () => {
  if (!openSettingsButton.hidden) openSettingsButton.focus();
});

function isFirebaseConfigured() {
  return Object.values(firebaseConfig).every((value) =>
    typeof value === "string" && value.length > 0 && !value.startsWith("YOUR_")
  );
}

function showSignedOut(message) {
  profileStatus.textContent = message;
  signedOutView.hidden = false;
  signedInView.hidden = true;
}

function showProfileError(message) {
  profileError.textContent = message;
  profileError.hidden = false;
}

function getProfileSaveError(error, item) {
  if (error.code === "permission-denied") {
    return `${item} could not sync. Publish the updated firestore.rules in Firebase Console.`;
  }
  if (error.code === "storage/unauthorized") {
    return "Photo upload was denied. Publish storage.rules in Firebase Console and confirm Firebase Storage is enabled.";
  }
  return error.message || `Could not save ${item}. Please try again.`;
}

function showSettingsStatus(message) {
  settingsStatus.textContent = message;
  settingsStatus.hidden = !message;
}

function showProfileActionStatus(message, isError = false) {
  profileActionStatus.textContent = message;
  profileActionStatus.hidden = !message;
  profileActionStatus.classList.toggle("is-error", isError);
}

function applyTheme(theme) {
  const selectedTheme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = selectedTheme;
  themeSelect.value = selectedTheme;

  try {
    window.localStorage.setItem("agfilms-theme", selectedTheme);
  } catch (error) {
    console.error("Could not save the appearance preference on this device:", error);
  }
}

function getSavedTheme() {
  try {
    return window.localStorage.getItem("agfilms-theme") || "dark";
  } catch (error) {
    console.error("Could not read the saved appearance preference:", error);
    return "dark";
  }
}

function notifyNavigationProfile(user, profile = {}) {
  const navigationProfile = {
    displayName: profile.displayName || user.displayName || "",
    photoURL: profile.photoURL || user.photoURL || ""
  };
  window.agfilmsProfile = navigationProfile;
  window.dispatchEvent(new CustomEvent("agfilms:profile-updated", {
    detail: navigationProfile
  }));
}

function renderProfile(user, profile = {}) {
  const fallbackName = user.isAnonymous
    ? "Guest"
    : user.displayName || user.email?.split("@")[0] || "AgFilms member";
  const name = profile.displayName || fallbackName;
  const email = profile.email || user.email || (user.isAnonymous ? "Guest account" : "Email unavailable");
  const photoURL = profile.photoURL || user.photoURL || "";
  const initial = name.trim().charAt(0) || email.charAt(0) || "A";
  const photo = document.getElementById("profilePhoto");
  const initialLabel = document.getElementById("profileInitial");

  document.getElementById("profileName").textContent = name;
  document.getElementById("profileEmail").textContent = email;
  document.getElementById("profileEmailDetail").textContent = email;
  document.getElementById("profileCreatedAt").textContent = formatDate(
    profile.createdAt || user.metadata.creationTime
  );
  profileNameInput.value = name;
  initialLabel.textContent = initial.toUpperCase();
  document.getElementById("profileAvatar").setAttribute("aria-label", `${name} profile photo`);

  photo.onerror = () => {
    photo.hidden = true;
  };
  if (photoURL) {
    photo.src = photoURL;
    photo.hidden = false;
  } else {
    photo.removeAttribute("src");
    photo.hidden = true;
  }

  notifyNavigationProfile(user, { displayName: name, photoURL });
}

function formatDate(value) {
  if (!value) return "Not available";
  const date = value.toDate ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function saveProfileDocument(db, user, fields) {
  return setDoc(doc(db, "users", user.uid), {
    email: user.email,
    ...fields,
    lastLoginAt: serverTimestamp()
  }, { merge: true });
}

if (!isFirebaseConfigured()) {
  showSignedOut("Set up Firebase to load your profile.");
} else {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const storage = getStorage(app);

  profileEditForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;

    const displayName = profileNameInput.value.trim();
    if (!displayName) {
      showProfileError("Enter a display name before saving.");
      return;
    }

    saveProfileButton.disabled = true;
    profileError.hidden = true;
    showSettingsStatus("Saving display name…");
    let accountProfileUpdated = false;
    try {
      await updateProfile(user, { displayName });
      accountProfileUpdated = true;
      renderProfile(user, { displayName, photoURL: user.photoURL || "" });
      await saveProfileDocument(db, user, { displayName });
      showSettingsStatus("Display name updated.");
    } catch (error) {
      console.error("Could not update the display name:", error);
      showSettingsStatus("");
      showProfileError(accountProfileUpdated
        ? `Display name changed in your account, but ${getProfileSaveError(error, "it")}`
        : getProfileSaveError(error, "the display name"));
    } finally {
      saveProfileButton.disabled = false;
    }
  });

  profilePhotoForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;

    const file = profilePhotoInput.files[0];
    if (!file) {
      showProfileError("Choose a profile photo to upload.");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      showProfileError("Choose a PNG, JPG or WebP image.");
      return;
    }
    if (file.size >= 5 * 1024 * 1024) {
      showProfileError("Choose an image smaller than 5 MB.");
      return;
    }

    uploadPhotoButton.disabled = true;
    profileError.hidden = true;
    showSettingsStatus("Uploading profile photo…");
    let accountPhotoUpdated = false;
    try {
      const photoReference = ref(storage, `profilePhotos/${user.uid}/avatar`);
      await uploadBytes(photoReference, file, { contentType: file.type });
      const photoURL = await getDownloadURL(photoReference);
      const displayName = user.displayName || profileNameInput.value.trim();
      await updateProfile(user, { photoURL });
      accountPhotoUpdated = true;
      renderProfile(user, { displayName, photoURL });
      await saveProfileDocument(db, user, { photoURL });
      profilePhotoForm.reset();
      showSettingsStatus("Profile photo updated.");
    } catch (error) {
      console.error("Could not update the profile photo:", error);
      showSettingsStatus("");
      showProfileError(accountPhotoUpdated
        ? `Photo changed in your account, but ${getProfileSaveError(error, "it")}`
        : getProfileSaveError(error, "the profile photo"));
    } finally {
      uploadPhotoButton.disabled = false;
    }
  });

  emailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;

    const email = document.getElementById("newEmail").value.trim();
    changeEmailButton.disabled = true;
    profileError.hidden = true;
    showSettingsStatus("Updating email…");
    let accountEmailUpdated = false;
    try {
      await updateEmail(user, email);
      accountEmailUpdated = true;
      document.getElementById("profileEmail").textContent = email;
      document.getElementById("profileEmailDetail").textContent = email;
      await getIdToken(user, true);
      await saveProfileDocument(db, user, {});
      emailForm.reset();
      showSettingsStatus("Email updated.");
    } catch (error) {
      console.error("Could not update the account email:", error);
      showSettingsStatus("");
      showProfileError(accountEmailUpdated
        ? `Email changed, but could not sync the account profile: ${error.message || "Please try again."}`
        : `Email update failed: ${error.message || "Please try again."}`);
    } finally {
      changeEmailButton.disabled = false;
    }
  });

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) return;

    const password = document.getElementById("newPassword").value;
    const confirmation = document.getElementById("confirmPassword").value;
    if (password !== confirmation) {
      showProfileError("The new passwords do not match.");
      return;
    }

    changePasswordButton.disabled = true;
    profileError.hidden = true;
    showSettingsStatus("Updating password…");
    try {
      await updatePassword(user, password);
      passwordForm.reset();
      showSettingsStatus("Password updated.");
    } catch (error) {
      console.error("Could not update the account password:", error);
      showSettingsStatus("");
      const detail = error.code === "auth/requires-recent-login"
        ? "Sign out and sign in again, then retry."
        : error.message || "Please try again.";
      showProfileError(`Password update failed: ${detail}`);
    } finally {
      changePasswordButton.disabled = false;
    }
  });

  themeSelect.addEventListener("change", async () => {
    const user = auth.currentUser;
    if (!user) return;

    const theme = themeSelect.value;
    applyTheme(theme);
    showProfileActionStatus("Saving appearance…");
    try {
      await saveProfileDocument(db, user, { theme });
      showProfileActionStatus("Appearance saved.");
    } catch (error) {
      console.error("Could not sync the appearance preference:", error);
      showProfileActionStatus(
        `Appearance changed on this device, but could not sync to your account: ${error.message || "Please try again."}`,
        true
      );
    }
  });

  onAuthStateChanged(auth, async (user) => {
    const loadSequence = ++profileLoadSequence;
    profileError.hidden = true;

    if (!user) {
      openSettingsButton.hidden = true;
      if (settingsDialog.open) settingsDialog.close();
      showProfileActionStatus("");
      showSignedOut("You’re signed out.");
      return;
    }

    profileStatus.textContent = "Loading your account profile…";
    signedOutView.hidden = true;
    signedInView.hidden = false;
    openSettingsButton.hidden = user.isAnonymous;
    signOutButton.disabled = false;
    showProfileActionStatus("");

    const fallbackName = user.isAnonymous
      ? "Guest"
      : user.displayName || user.email?.split("@")[0] || "AgFilms member";
    renderProfile(user, { displayName: fallbackName });
    document.getElementById("profileCreatedAt").textContent =
      formatDate(user.metadata.creationTime);
    profileStatus.textContent = "You’re signed in to your account.";

    if (user.isAnonymous) {
      applyTheme(getSavedTheme());
      return;
    }

    if (profileSyncFailed) {
      profileError.textContent =
        "You’re signed in, but Firestore could not sync the profile. Check that the database exists and firestore.rules are deployed.";
      profileError.hidden = false;
    }

    try {
      const profileSnapshot = await getDoc(doc(db, "users", user.uid));
      if (loadSequence !== profileLoadSequence) return;

      const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
      renderProfile(user, profile);
      applyTheme(profile.theme || getSavedTheme());
    } catch (error) {
      if (loadSequence !== profileLoadSequence) return;
      console.error("Could not load the account profile:", error);
      profileError.textContent = profileSyncFailed
        ? "You’re signed in, but Firestore could not sync the profile. Check that the database and deployed rules are available."
        : `Your Firebase account is shown, but the Firestore profile could not load: ${error.message || "Please check Firestore settings."}`;
      profileError.hidden = false;
      profileStatus.textContent = "You’re signed in to your account.";
    }
  });

  signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    profileStatus.textContent = "Signing out…";
    showProfileActionStatus("");

    try {
      await signOut(auth);
    } catch (error) {
      console.error("Could not sign out:", error);
      showProfileActionStatus(error.message || "Sign out failed. Please try again.", true);
      profileStatus.textContent = "You’re still signed in.";
      signOutButton.disabled = false;
    }
  });
}
