export async function fetch_user_profile(
  user_id: string,
  user_repo: { findById: (id: string) => Promise<Record<string, unknown> | null> },
): Promise<Record<string, unknown> | null> {
  const raw_profile = await user_repo.findById(user_id);
  return raw_profile;
}
