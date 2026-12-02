import { PasswordField } from "../components/PasswordField";
import { ActionButton } from "../components/ActionButton";
import { ErrorNotice, LoadingRows } from "../components/PageFeedback";
import { pasteTrimmed } from "../inputFormatting";
import { useState, useEffect, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getMe, updateMe } from "../../lib/authApi";
import { getSessionId } from "../../lib/auth";
import { ToastContainer } from "../components/Toast";
import { useToast } from "../components/useToast";
import "./profile.css";

export function ProfilePage() {
    const queryClient = useQueryClient();
    const sessionId = getSessionId();
    const { toasts, addToast, dismissToast } = useToast();

    // Query authenticated user profile
    const {
        data: user,
        isLoading,
        isError,
        error,
        refetch,
    } = useQuery({
        queryKey: ["auth", "me", sessionId],
        queryFn: getMe,
        enabled: Boolean(sessionId),
    });

    // Profile details edit form state
    const [fullName, setFullName] = useState("");
    const [email, setEmail] = useState("");

    // Password change form state
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [passwordError, setPasswordError] = useState<string | null>(null);

    // Sync input fields when user profile data loads
    useEffect(() => {
        if (user) {
            setFullName(user.full_name);
            setEmail(user.email);
        }
    }, [user]);

    // Mutation: Update Name and Email
    const updateProfileMutation = useMutation({
        mutationFn: (payload: { full_name?: string; email?: string }) =>
            updateMe(payload),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
            addToast("Profile updated successfully.", "success");
        },
        onError: (err) => {
            const message =
                err instanceof Error
                    ? err.message
                    : "Could not update profile. Please try again.";
            addToast(message, "error");
        },
    });

    // Mutation: Change Password
    const changePasswordMutation = useMutation({
        mutationFn: (payload: {
            current_password: string;
            new_password: string;
        }) => updateMe(payload),
        onSuccess: async () => {
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
            setPasswordError(null);
            addToast("Password changed successfully.", "success");
        },
        onError: (err) => {
            const message =
                err instanceof Error
                    ? err.message
                    : "Could not change password. Please try again.";
            setPasswordError(message);
            addToast(message, "error");
        },
    });

    const handleUpdateProfile = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (updateProfileMutation.isPending) return;
        const trimmedName = fullName.trim();
        const trimmedEmail = email.trim();

        if (!trimmedName || !trimmedEmail) {
            addToast("Name and email are required.", "error");
            return;
        }

        updateProfileMutation.mutate({
            full_name: trimmedName,
            email: trimmedEmail,
        });
    };

    const handleChangePassword = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (changePasswordMutation.isPending) return;
        setPasswordError(null);

        if (!currentPassword) {
            setPasswordError("Current password is required.");
            addToast("Current password is required.", "error");
            return;
        }

        if (Array.from(newPassword).length < 8) {
            const msg = "New password must be at least 8 characters.";
            setPasswordError(msg);
            addToast(msg, "error");
            return;
        }

        if (newPassword !== confirmPassword) {
            const msg = "New passwords do not match.";
            setPasswordError(msg);
            addToast(msg, "error");
            return;
        }

        changePasswordMutation.mutate({
            current_password: currentPassword,
            new_password: newPassword,
        });
    };

    const formattedDate = user?.created_at
        ? new Date(user.created_at).toLocaleDateString(undefined, {
              year: "numeric",
              month: "long",
              day: "numeric",
          })
        : "—";

    return (
        <div className="profile-page">
            <ToastContainer toasts={toasts} onDismiss={dismissToast} />

            <header className="profile-header">
                <h1>User Profile</h1>
                <p className="profile-subtitle">
                    Manage your personal information and account security.
                </p>
            </header>

            {isLoading && <LoadingRows label="Loading profile…" />}
            {isError && (
                <ErrorNotice
                    title="Could not load profile."
                    description={
                        error instanceof Error ? error.message : undefined
                    }
                    error={error}
                    onRetry={() => void refetch()}
                />
            )}

            {user && (
                <>
                    {/* Account Summary */}
                    <section
                        className="profile-card"
                        aria-labelledby="summary-heading"
                    >
                        <h2 id="summary-heading">Account Overview</h2>
                        <div className="profile-summary-grid">
                            <div className="profile-summary-item">
                                <span className="profile-summary-label">
                                    Full Name
                                </span>
                                <span
                                    className="profile-summary-value"
                                    data-testid="profile-name"
                                >
                                    {user.full_name}
                                </span>
                            </div>
                            <div className="profile-summary-item">
                                <span className="profile-summary-label">
                                    Email Address
                                </span>
                                <span
                                    className="profile-summary-value"
                                    data-testid="profile-email"
                                >
                                    {user.email}
                                </span>
                            </div>
                            <div className="profile-summary-item">
                                <span className="profile-summary-label">
                                    Team
                                </span>
                                <span
                                    className="profile-summary-value"
                                    data-testid="profile-team"
                                >
                                    {user.team?.name ?? "No Team"}
                                </span>
                            </div>
                            <div className="profile-summary-item">
                                <span className="profile-summary-label">
                                    Role
                                </span>
                                <span
                                    className="profile-role-badge"
                                    data-testid="profile-role"
                                >
                                    {user.team?.role ?? "read_only"}
                                </span>
                            </div>
                            <div className="profile-summary-item">
                                <span className="profile-summary-label">
                                    Member Since
                                </span>
                                <span
                                    className="profile-summary-value"
                                    data-testid="profile-created"
                                >
                                    {formattedDate}
                                </span>
                            </div>
                        </div>
                    </section>

                    {/* Edit Profile Form */}
                    <section
                        className="profile-card"
                        aria-labelledby="edit-profile-heading"
                    >
                        <h2 id="edit-profile-heading">Edit Profile Details</h2>
                        <form
                            className="profile-form"
                            onSubmit={handleUpdateProfile}
                            data-testid="edit-profile-form"
                        >
                            <div className="profile-form-group">
                                <label htmlFor="profile-fullname">
                                    Full Name
                                </label>
                                <input
                                    id="profile-fullname"
                                    type="text"
                                    className="profile-input"
                                    value={fullName}
                                    onChange={(e) =>
                                        setFullName(e.target.value)
                                    }
                                    required
                                    maxLength={150}
                                    placeholder="Enter your full name"
                                />
                            </div>

                            <div className="profile-form-group">
                                <label htmlFor="profile-email-input">
                                    Email Address
                                </label>
                                <input
                                    id="profile-email-input"
                                    type="email"
                                    autoComplete="email"
                                    onPaste={(event) =>
                                        pasteTrimmed(event, setEmail)
                                    }
                                    className="profile-input"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    required
                                    placeholder="Enter your email"
                                />
                            </div>

                            <ActionButton
                                type="submit"
                                className="profile-button"
                                pending={updateProfileMutation.isPending}
                                success={updateProfileMutation.isSuccess}
                                failed={updateProfileMutation.isError}
                                pendingLabel="Saving…"
                            >
                                Save Details
                            </ActionButton>
                        </form>
                    </section>

                    {/* Change Password Form */}
                    <section
                        className="profile-card"
                        aria-labelledby="change-password-heading"
                    >
                        <h2 id="change-password-heading">Change Password</h2>
                        <form
                            className="profile-form"
                            onSubmit={handleChangePassword}
                            data-testid="change-password-form"
                        >
                            <div className="profile-form-group">
                                <PasswordField
                                    id="profile-current-password"
                                    value={currentPassword}
                                    onChange={setCurrentPassword}
                                    label="Current Password"
                                    autoComplete="current-password"
                                />
                            </div>

                            <div className="profile-form-group">
                                <PasswordField
                                    id="profile-new-password"
                                    value={newPassword}
                                    onChange={setNewPassword}
                                    label="New Password"
                                    autoComplete="new-password"
                                    guide
                                />
                            </div>

                            <div className="profile-form-group">
                                <PasswordField
                                    id="profile-confirm-password"
                                    value={confirmPassword}
                                    onChange={setConfirmPassword}
                                    label="Confirm New Password"
                                    autoComplete="new-password"
                                />
                            </div>

                            {passwordError && (
                                <p role="alert" className="profile-error">
                                    {passwordError}
                                </p>
                            )}

                            <ActionButton
                                type="submit"
                                className="profile-button"
                                pending={changePasswordMutation.isPending}
                                success={changePasswordMutation.isSuccess}
                                failed={changePasswordMutation.isError}
                                pendingLabel="Saving…"
                            >
                                Change Password
                            </ActionButton>
                        </form>
                    </section>
                </>
            )}
        </div>
    );
}
