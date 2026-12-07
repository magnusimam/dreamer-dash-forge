import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/lib/supabase";
import { useUser } from "@/contexts/UserContext";
import { getInitData } from "@/lib/telegram";

// ============================================================
// HEARTBEAT — updates last_active every 60s
// ============================================================

export function useHeartbeat() {
  const { dbUser } = useUser();

  useEffect(() => {
    if (!dbUser?.id) return;

    const ping = () => {
      supabase
        .rpc("touch_last_active", { p_init_data: getInitData() })
        .then(() => {});
    };

    // Ping immediately on mount
    ping();

    // Then every 60 seconds
    const interval = setInterval(ping, 60000);
    return () => clearInterval(interval);
  }, [dbUser?.id]);
}

export function isUserOnline(lastActive: string | null): boolean {
  if (!lastActive) return false;
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  return new Date(lastActive).getTime() > fiveMinutesAgo;
}

export function formatLastSeen(lastActive: string | null): string {
  if (!lastActive) return "never";
  const now = Date.now();
  const last = new Date(lastActive).getTime();
  const diff = now - last;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) {
    const time = new Date(lastActive).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
    return `today at ${time}`;
  }
  if (days === 1) {
    const time = new Date(lastActive).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
    return `yesterday at ${time}`;
  }
  if (days < 7) return `${days}d ago`;
  return new Date(lastActive).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// ============================================================
// LEVEL SYSTEM
// ============================================================

const LEVEL_THRESHOLDS = [0, 30, 80, 180, 350, 600, 1000, 1600, 2500, 3800, 5500, 7700, 10500, 14000, 18500, 24000, 30500, 38500, 48000, 59000, 72000, 87000, 104500, 125000, 148500, 175500, 206000, 241000, 281000, 326500, 378000, 436000, 501000, 573500, 654500, 744500, 844000, 954000, 1075000, 1208000, 1354000, 1514000, 1689000, 1880000, 2088000, 2314000, 2559000, 2824000, 3110000, 3418000];

export function getDreamerLevel(engagementPoints: number): { level: number; currentXP: number; nextXP: number; progress: number; title: string } {
  let level = 1;
  for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
    if (engagementPoints >= LEVEL_THRESHOLDS[i]) {
      level = i + 1;
      break;
    }
  }
  const currentThreshold = LEVEL_THRESHOLDS[level - 1] || 0;
  const nextThreshold = LEVEL_THRESHOLDS[level] || currentThreshold + 1000;
  const progress = Math.min(((engagementPoints - currentThreshold) / (nextThreshold - currentThreshold)) * 100, 100);

  const titles = ["Newcomer", "Explorer", "Learner", "Contributor", "Builder", "Achiever", "Champion", "Leader", "Master", "Legend"];
  const titleIndex = Math.min(Math.floor((level - 1) / 5), titles.length - 1);

  return { level, currentXP: engagementPoints, nextXP: nextThreshold, progress, title: titles[titleIndex] };
}

// ============================================================
// COMMUNITY SUPPORT
// ============================================================

export function useSupportCampaigns() {
  return useQuery({
    queryKey: ["support_campaigns"],
    queryFn: async () => {
      const { data, error } = await supabase.from("support_campaigns").select("*").eq("is_active", true).order("created_at", { ascending: false });
      if (error) throw error;
      // Get total contributed per campaign
      const ids = (data || []).map((c: any) => c.id);
      const { data: contribs } = ids.length > 0 ? await supabase.from("support_contributions").select("campaign_id, user_id, amount").eq("status", "approved").in("campaign_id", ids) : { data: [] };
      const totals: Record<string, { amount: number; uniqueUsers: Set<string> }> = {};
      (contribs || []).forEach((c: any) => {
        if (!totals[c.campaign_id]) totals[c.campaign_id] = { amount: 0, uniqueUsers: new Set() };
        totals[c.campaign_id].amount += c.amount;
        totals[c.campaign_id].uniqueUsers.add(c.user_id);
      });
      return (data || []).map((c: any) => ({ ...c, total_raised: totals[c.id]?.amount || 0, contributor_count: totals[c.id]?.uniqueUsers.size || 0 }));
    },
  });
}

export function useAllSupportCampaignsAdmin() {
  return useQuery({
    queryKey: ["admin_support_campaigns"],
    queryFn: async () => {
      const { data, error } = await supabase.from("support_campaigns").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useSubmitContribution() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ campaignId, amount, proofUrl }: { campaignId: string; amount: number; proofUrl: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("submit_contribution", { p_init_data: getInitData(), p_campaign_id: campaignId, p_amount: amount, p_proof_url: proofUrl });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support_campaigns"] });
    },
  });
}

export function useCreateSupportCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (campaign: { title: string; description?: string; beneficiary_name: string; beneficiary_user_id?: string; target_amount: number; bank_name?: string; account_number?: string; account_name?: string; dr_reward_per_1000?: number; xp_reward_per_1000?: number }) => {
      const { data, error } = await supabase.rpc("admin_create_support_campaign", {
        p_init_data: getInitData(),
        p_title: campaign.title,
        p_beneficiary_name: campaign.beneficiary_name,
        p_target_amount: campaign.target_amount,
        p_description: campaign.description,
        p_beneficiary_user_id: campaign.beneficiary_user_id,
        p_bank_name: campaign.bank_name,
        p_account_number: campaign.account_number,
        p_account_name: campaign.account_name,
        p_dr_reward_per_1000: campaign.dr_reward_per_1000,
        p_xp_reward_per_1000: campaign.xp_reward_per_1000,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support_campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["admin_support_campaigns"] });
    },
  });
}

export function usePendingContributions() {
  return useQuery({
    queryKey: ["pending_contributions"],
    queryFn: async () => {
      const { data, error } = await supabase.from("support_contributions").select("*").eq("status", "pending").order("created_at", { ascending: false });
      if (error) throw error;
      if (!data || data.length === 0) return [];
      const userIds = [...new Set(data.map((c: any) => c.user_id))];
      const campIds = [...new Set(data.map((c: any) => c.campaign_id))];
      const [usersRes, campsRes] = await Promise.all([
        supabase.from("users").select("id, first_name, last_name, username, telegram_id").in("id", userIds),
        supabase.from("support_campaigns").select("id, title").in("id", campIds),
      ]);
      const userMap: Record<string, any> = {};
      (usersRes.data || []).forEach((u: any) => { userMap[u.id] = u; });
      const campMap: Record<string, any> = {};
      (campsRes.data || []).forEach((c: any) => { campMap[c.id] = c; });
      return data.map((c: any) => ({ ...c, user: userMap[c.user_id], campaign: campMap[c.campaign_id] }));
    },
  });
}

export function useApproveContribution() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (contributionId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("approve_contribution", { p_init_data: getInitData(), p_contribution_id: contributionId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending_contributions"] });
      queryClient.invalidateQueries({ queryKey: ["support_campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["campaign_contributors"] });
    },
  });
}

export function useCampaignContributors(campaignId: string | null) {
  return useQuery({
    queryKey: ["campaign_contributors", campaignId],
    queryFn: async () => {
      if (!campaignId) return [];
      const { data } = await supabase
        .from("support_contributions")
        .select("*")
        .eq("campaign_id", campaignId)
        .eq("status", "approved")
        .order("created_at", { ascending: false });
      if (!data || data.length === 0) return [];
      const userIds = [...new Set(data.map((c: any) => c.user_id))];
      const { data: users } = await supabase.from("users").select("id, first_name, last_name, username").in("id", userIds);
      const userMap: Record<string, any> = {};
      (users || []).forEach((u: any) => { userMap[u.id] = u; });
      return data.map((c: any) => ({ ...c, user: userMap[c.user_id] }));
    },
    enabled: !!campaignId,
  });
}

export function useRejectContribution() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (contributionId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("reject_contribution", { p_init_data: getInitData(), p_contribution_id: contributionId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending_contributions"] });
    },
  });
}

export function useGrantAnniversaryBonus() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (date?: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("grant_anniversary_bonus", {
        p_init_data: getInitData(),
        ...(date ? { p_date: date } : {}),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      if (data?.success) {
        queryClient.invalidateQueries({ queryKey: ["users"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
      }
    },
  });
}

export function useAnniversaryTier() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["anniversary_tier", dbUser?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_anniversary_tier", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
    staleTime: 5 * 60 * 1000,
  });
}

export function useClaimAnniversaryTierBonus() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_anniversary_tier_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      if (data?.success) {
        refreshUser();
        queryClient.invalidateQueries({ queryKey: ["anniversary_tier"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
      }
    },
  });
}

export function useCommunityGiverBonus() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["community_giver_bonus", dbUser?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_community_giver_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
    staleTime: 5 * 60 * 1000,
  });
}

export function useClaimCommunityGiverBonus() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_community_giver_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      if (data?.success) {
        refreshUser();
        queryClient.invalidateQueries({ queryKey: ["community_giver_bonus"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
      }
    },
  });
}

export function useWeeklyMvpBonus() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["weekly_mvp_bonus", dbUser?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_weekly_mvp_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
    staleTime: 5 * 60 * 1000,
  });
}

export function useClaimWeeklyMvpBonus() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_weekly_mvp_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      if (data?.success) {
        refreshUser();
        queryClient.invalidateQueries({ queryKey: ["weekly_mvp_bonus"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
      }
    },
  });
}

export function useCommunityAwardBonus() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["community_award_bonus", dbUser?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_community_award_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
    staleTime: 5 * 60 * 1000,
  });
}

export function useClaimCommunityAwardBonus() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_community_award_bonus", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: (data: any) => {
      if (data?.success) {
        refreshUser();
        queryClient.invalidateQueries({ queryKey: ["community_award_bonus"] });
        queryClient.invalidateQueries({ queryKey: ["transactions"] });
      }
    },
  });
}

export function useContributionLeaderboard() {
  return useQuery({
    queryKey: ["contribution_leaderboard"],
    queryFn: async () => {
      // Get direct support contributions
      const { data: contribs } = await supabase.from("support_contributions").select("user_id, amount").eq("status", "approved");

      // Get promo claims (each = ₦2,500 spent on The Stolen Breath)
      const PROMO_NAIRA_VALUE = 2500;
      const { data: promos } = await supabase.from("promo_codes").select("claimed_by").eq("is_used", true).not("claimed_by", "is", null);

      // Merge both into one leaderboard
      const totals: Record<string, { amount: number; count: number; support_amount: number; promo_amount: number; support_count: number; promo_count: number }> = {};

      (contribs || []).forEach((c: any) => {
        if (!totals[c.user_id]) totals[c.user_id] = { amount: 0, count: 0, support_amount: 0, promo_amount: 0, support_count: 0, promo_count: 0 };
        totals[c.user_id].amount += c.amount;
        totals[c.user_id].count += 1;
        totals[c.user_id].support_amount += c.amount;
        totals[c.user_id].support_count += 1;
      });

      (promos || []).forEach((p: any) => {
        if (!totals[p.claimed_by]) totals[p.claimed_by] = { amount: 0, count: 0, support_amount: 0, promo_amount: 0, support_count: 0, promo_count: 0 };
        totals[p.claimed_by].amount += PROMO_NAIRA_VALUE;
        totals[p.claimed_by].count += 1;
        totals[p.claimed_by].promo_amount += PROMO_NAIRA_VALUE;
        totals[p.claimed_by].promo_count += 1;
      });

      // Fetch all users (including those with zero contributions)
      const { data: allUsers } = await supabase.from("users").select("id, first_name, last_name, username, photo_url, last_active");
      const result = (allUsers || []).map((u: any) => ({
        user: u,
        user_id: u.id,
        amount: totals[u.id]?.amount || 0,
        count: totals[u.id]?.count || 0,
        support_amount: totals[u.id]?.support_amount || 0,
        promo_amount: totals[u.id]?.promo_amount || 0,
        support_count: totals[u.id]?.support_count || 0,
        promo_count: totals[u.id]?.promo_count || 0,
      }));

      return result.sort((a, b) => b.amount - a.amount);
    },
    staleTime: 30000,
  });
}

// ============================================================
// STREAK BONUSES
// ============================================================

export function getStreakReward(milestone: number): number {
  return 500 + ((milestone / 30) - 1) * 1000;
}

export function useStreakBonusesClaimed() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["streak_bonuses", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [] as number[];
      const { data } = await supabase
        .from("streak_bonuses_claimed")
        .select("streak_milestone")
        .eq("user_id", dbUser.id);
      return (data || []).map((r: any) => r.streak_milestone);
    },
    enabled: !!dbUser,
  });
}

export function useClaimStreakBonus() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (milestone: number) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_streak_bonus", {
        p_init_data: getInitData(),
        p_milestone: milestone,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["streak_bonuses"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useRestoreStreak() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("restore_streak", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["checkin_today"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function getStreakRestoreCost(streak: number): number {
  if (streak >= 90) return 5000;
  if (streak >= 61) return 2000;
  if (streak >= 31) return 1000;
  if (streak >= 15) return 500;
  if (streak >= 8) return 250;
  return 100;
}

// ============================================================
// MAGIC BOXES
// ============================================================

export function useMagicBoxes() {
  return useQuery({
    queryKey: ["magic_boxes"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("magic_boxes")
        .select("*")
        .eq("status", "active")
        .order("created_at", { ascending: false });
      if (error) throw error;
      // Get entry counts
      const ids = (data || []).map((b: any) => b.id);
      const { data: entries } = ids.length > 0 ? await supabase.from("magic_box_entries").select("box_id").in("box_id", ids) : { data: [] };
      const counts: Record<string, number> = {};
      (entries || []).forEach((e: any) => { counts[e.box_id] = (counts[e.box_id] || 0) + 1; });
      return (data || []).map((b: any) => ({ ...b, entry_count: counts[b.id] || 0 }));
    },
  });
}

export function useUserBoxEntries() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["user_box_entries", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return {};
      const { data } = await supabase.from("magic_box_entries").select("box_id, claimed").eq("user_id", dbUser.id);
      const map: Record<string, boolean> = {};
      (data || []).forEach((e: any) => { map[e.box_id] = e.claimed; });
      return map;
    },
    enabled: !!dbUser,
  });
}

export function useOpenMagicBox() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (boxId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("open_magic_box", { p_init_data: getInitData(), p_box_id: boxId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["magic_boxes"] });
      queryClient.invalidateQueries({ queryKey: ["user_box_entries"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useClaimMagicBox() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (boxId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_magic_box", { p_init_data: getInitData(), p_box_id: boxId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["user_box_entries"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useCreateMagicBox() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (box: { title: string; description?: string; entry_fee: number; prize_dr: number; prize_xp: number; prize_custom?: string; max_entries?: number; allowed_usernames?: string[]; expires_at?: string; reveal_at?: string }) => {
      const { data, error } = await supabase.rpc("admin_create_magic_box", {
        p_init_data: getInitData(),
        p_title: box.title,
        p_entry_fee: box.entry_fee,
        p_prize_dr: box.prize_dr,
        p_prize_xp: box.prize_xp,
        p_description: box.description,
        p_prize_custom: box.prize_custom,
        p_max_entries: box.max_entries,
        p_allowed_usernames: box.allowed_usernames,
        p_expires_at: box.expires_at,
        p_reveal_at: box.reveal_at,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["magic_boxes"] });
    },
  });
}

export function useAllMagicBoxesAdmin() {
  return useQuery({
    queryKey: ["admin_magic_boxes"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("magic_boxes")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useMagicBoxParticipants(boxId: string | null) {
  return useQuery({
    queryKey: ["magic_box_participants", boxId],
    queryFn: async () => {
      if (!boxId) return [];
      const { data, error } = await supabase
        .from("magic_box_entries")
        .select("*")
        .eq("box_id", boxId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (!data || data.length === 0) return [];
      const userIds = data.map((e: any) => e.user_id);
      const { data: users } = await supabase.from("users").select("id, first_name, last_name, username").in("id", userIds);
      const userMap: Record<string, any> = {};
      (users || []).forEach((u: any) => { userMap[u.id] = u; });
      return data.map((e: any) => ({ ...e, user: userMap[e.user_id] }));
    },
    enabled: !!boxId,
  });
}

// ============================================================
// LEVEL REWARDS
// ============================================================

export function useLevelRewardsClaimed() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["level_rewards_claimed", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [] as number[];
      const { data } = await supabase
        .from("level_rewards_claimed")
        .select("level")
        .eq("user_id", dbUser.id);
      return (data || []).map((r: any) => r.level);
    },
    enabled: !!dbUser,
  });
}

export function useClaimLevelReward() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (level: number) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_level_reward", {
        p_init_data: getInitData(),
        p_level: level,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["level_rewards_claimed"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function getLevelReward(level: number): number {
  return Math.min(200 * Math.pow(3, level - 1), 10000);
}

// ============================================================
// DREAM PAIRS
// ============================================================

export function useMyPair() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["my_pair", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return null;
      const { data } = await supabase
        .from("dream_pairs")
        .select("*")
        .or(`user1_id.eq.${dbUser.id},user2_id.eq.${dbUser.id}`)
        .eq("status", "active")
        // Skip next week's pair (from an extension or Pair Again) until it starts
        .lte("week_start", new Date().toISOString().split("T")[0])
        .order("week_start", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!data) return null;
      const partnerId = data.user1_id === dbUser.id ? data.user2_id : data.user1_id;
      const { data: partner } = await supabase
        .from("users")
        .select("id, telegram_id, first_name, last_name, username, photo_url, last_active, streak, status, last_check_in")
        .eq("id", partnerId)
        .maybeSingle();

      // Check if partner has checked in today
      const today = new Date().toISOString().split("T")[0];
      const { data: todayCheckin } = await supabase
        .from("daily_checkins")
        .select("id")
        .eq("user_id", partnerId)
        .eq("check_in_date", today)
        .maybeSingle();

      // Get partner's activity count this week
      const { count: weekActivityCount } = await supabase
        .from("activity_logs")
        .select("*", { count: "exact", head: true })
        .eq("user_id", partnerId)
        .gte("logged_at", data.week_start);

      return {
        ...data,
        partner,
        partner_checked_in_today: !!todayCheckin,
        partner_activities_this_week: weekActivityCount ?? 0,
        i_am_user1: data.user1_id === dbUser.id,
        my_checked_for_partner: data.user1_id === dbUser.id ? data.user1_checked_for_2 : data.user2_checked_for_1,
        i_rated: data.user1_id === dbUser.id ? data.rating_from_1 !== null : data.rating_from_2 !== null,
        rating_i_received: data.user1_id === dbUser.id ? data.rating_from_2 : data.rating_from_1,
        partner_rated_me: data.user1_id === dbUser.id ? data.rating_from_2 !== null : data.rating_from_1 !== null,
        extension_requested_by: data.extension_requested_by,
        extension_status: data.extension_status,
        i_requested_extension: data.extension_requested_by === dbUser.id,
        partner_requested_extension: data.extension_requested_by !== null && data.extension_requested_by !== dbUser.id,
      };
    },
    enabled: !!dbUser,
  });
}

export function useIsInQueue() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["pair_queue", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return false;
      const { data } = await supabase.from("pair_queue").select("user_id").eq("user_id", dbUser.id).maybeSingle();
      return !!data;
    },
    enabled: !!dbUser,
  });
}

export function useJoinPairQueue() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("join_pair_queue", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my_pair"] });
      queryClient.invalidateQueries({ queryKey: ["pair_queue"] });
    },
  });
}

export function useRatePair() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pairId, rating, comment }: { pairId: string; rating: number; comment?: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("rate_pair", {
        p_init_data: getInitData(),
        p_pair_id: pairId,
        p_rating: rating,
        p_comment: comment || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my_pair"] });
    },
  });
}

export function useRequestPairExtension() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pairId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("request_pair_extension", { p_init_data: getInitData(), p_pair_id: pairId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["my_pair"] }); },
  });
}

export function useAcceptPairExtension() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pairId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("accept_pair_extension", {
        p_init_data: getInitData(),
        p_pair_id: pairId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { refreshUser(); queryClient.invalidateQueries({ queryKey: ["my_pair"] }); queryClient.invalidateQueries({ queryKey: ["transactions"] }); },
  });
}

export function useDenyPairExtension() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pairId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("deny_pair_extension", { p_init_data: getInitData(), p_pair_id: pairId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["my_pair"] }); },
  });
}

export interface PairAgainPartner {
  id: string;
  first_name: string;
  last_name: string | null;
  username: string | null;
  photo_url: string | null;
  telegram_id: number | null;
  last_week: string;
  weeks_together: number;
  picked_me: boolean;
}

export function usePairAgainOptions() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["pair_again", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return null;
      const { data, error } = await supabase.rpc("get_pair_again_options", { p_init_data: getInitData() });
      if (error) throw error;
      return data as { success: boolean; my_pick: string | null; is_grace_day: boolean; partners: PairAgainPartner[] };
    },
    enabled: !!dbUser,
  });
}

export function useSetPairAgainPick() {
  const { refreshUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (partnerId: string) => {
      const { data, error } = await supabase.rpc("set_pair_again_pick", { p_init_data: getInitData(), p_partner_id: partnerId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["pair_again"] });
      queryClient.invalidateQueries({ queryKey: ["my_pair"] });
      queryClient.invalidateQueries({ queryKey: ["pair_queue"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useClearPairAgainPick() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("clear_pair_again_pick", { p_init_data: getInitData() });
      if (error) throw error;
      return data;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["pair_again"] }); },
  });
}

export function useCheckinForPair() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pairId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("checkin_for_pair", {
        p_init_data: getInitData(),
        p_pair_id: pairId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my_pair"] });
      queryClient.invalidateQueries({ queryKey: ["admin_users"] });
    },
  });
}

export function useUserPairRating(userId: string | null) {
  return useQuery({
    queryKey: ["pair_rating", userId],
    queryFn: async () => {
      if (!userId) return { avg: 0, count: 0 };
      const { data: pair1 } = await supabase.from("dream_pairs").select("rating_from_2").eq("user1_id", userId).not("rating_from_2", "is", null);
      const { data: pair2 } = await supabase.from("dream_pairs").select("rating_from_1").eq("user2_id", userId).not("rating_from_1", "is", null);
      const ratings = [
        ...(pair1 || []).map((p: any) => p.rating_from_2),
        ...(pair2 || []).map((p: any) => p.rating_from_1),
      ];
      if (ratings.length === 0) return { avg: 0, count: 0 };
      const avg = ratings.reduce((s, r) => s + r, 0) / ratings.length;
      return { avg: Math.round(avg * 10) / 10, count: ratings.length };
    },
    enabled: !!userId,
    staleTime: 60000,
  });
}

// ============================================================
// COMMUNITY DASHBOARD
// ============================================================

export function useGiftWall() {
  return useQuery({
    queryKey: ["gift_wall"],
    queryFn: async () => {
      // Fetch all 5 sources in parallel
      const [missionRes, promoRes, transferRes, magicBoxRes, contribRes] = await Promise.all([
        supabase.from("mission_completions").select("*").eq("status", "approved").not("proof_url", "is", null).order("completed_at", { ascending: false }).limit(20),
        supabase.from("promo_codes").select("*").eq("is_used", true).order("claimed_at", { ascending: false }).limit(15),
        supabase.from("transactions").select("*").eq("type", "transfer_out").order("created_at", { ascending: false }).limit(15),
        supabase.from("magic_box_entries").select("*").eq("claimed", true).order("claimed_at", { ascending: false }).limit(15),
        supabase.from("support_contributions").select("*").eq("status", "approved").order("reviewed_at", { ascending: false }).limit(15),
      ]);

      // Collect all unique user IDs and mission/box IDs
      const userIds = new Set<string>();
      const missionIds = new Set<string>();
      const boxIds = new Set<string>();
      const campIds = new Set<string>();
      (missionRes.data || []).forEach((g: any) => { userIds.add(g.user_id); missionIds.add(g.mission_id); });
      (promoRes.data || []).forEach((p: any) => { if (p.claimed_by) userIds.add(p.claimed_by); });
      (transferRes.data || []).forEach((t: any) => { userIds.add(t.user_id); });
      (magicBoxRes.data || []).forEach((b: any) => { userIds.add(b.user_id); boxIds.add(b.box_id); });
      (contribRes.data || []).forEach((c: any) => { userIds.add(c.user_id); campIds.add(c.campaign_id); });

      // Batch fetch users, missions, and boxes
      const [usersRes, missionsRes, boxesRes, campsRes] = await Promise.all([
        userIds.size > 0 ? supabase.from("users").select("id, first_name, last_name, username, photo_url, last_active").in("id", [...userIds]) : { data: [] },
        missionIds.size > 0 ? supabase.from("missions").select("id, title").in("id", [...missionIds]) : { data: [] },
        boxIds.size > 0 ? supabase.from("magic_boxes").select("id, title, prize_dr, prize_xp, prize_custom").in("id", [...boxIds]) : { data: [] },
        campIds.size > 0 ? supabase.from("support_campaigns").select("id, title").in("id", [...campIds]) : { data: [] },
      ]);

      const userMap: Record<string, any> = {};
      (usersRes.data || []).forEach((u: any) => { userMap[u.id] = u; });
      const missionMap: Record<string, any> = {};
      (missionsRes.data || []).forEach((m: any) => { missionMap[m.id] = m; });
      const boxMap: Record<string, any> = {};
      (boxesRes.data || []).forEach((b: any) => { boxMap[b.id] = b; });
      const campMap: Record<string, any> = {};
      ((campsRes as any).data || []).forEach((c: any) => { campMap[c.id] = c; });

      // Build feed
      const feed: any[] = [];
      (missionRes.data || []).forEach((g: any) => {
        feed.push({ type: "mission", user: userMap[g.user_id], title: missionMap[g.mission_id]?.title, date: g.completed_at, id: "m-" + g.id, user_id: g.user_id });
      });
      (promoRes.data || []).forEach((p: any) => {
        if (!p.claimed_by) return;
        feed.push({ type: "promo", user: userMap[p.claimed_by], title: p.description || "Promo reward", date: p.claimed_at, id: "p-" + p.id, user_id: p.claimed_by });
      });
      (transferRes.data || []).forEach((t: any) => {
        feed.push({ type: "transfer", user: userMap[t.user_id], title: t.description, amount: Math.abs(t.amount), date: t.created_at, id: "t-" + t.id, user_id: t.user_id });
      });
      (magicBoxRes.data || []).forEach((b: any) => {
        const box = boxMap[b.box_id];
        const prizeText = [box?.prize_dr ? `${box.prize_dr} DR` : null, box?.prize_xp ? `${box.prize_xp} XP` : null, box?.prize_custom].filter(Boolean).join(" + ");
        feed.push({ type: "magicbox", user: userMap[b.user_id], title: `opened ${box?.title || "Magic Box"} — won ${prizeText}`, date: b.claimed_at || b.created_at, id: "mb-" + b.id, user_id: b.user_id });
      });

      (contribRes.data || []).forEach((c: any) => {
        const camp = campMap[c.campaign_id];
        feed.push({ type: "support", user: userMap[c.user_id], title: `contributed ₦${c.amount.toLocaleString()} to ${camp?.title || "Community Support"}`, date: c.reviewed_at || c.created_at, id: "sc-" + c.id, user_id: c.user_id });
      });

      feed.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return feed.slice(0, 40);
    },
    staleTime: 30000,
    refetchInterval: 60000,
  });
}

export function useCommunityStats() {
  return useQuery({
    queryKey: ["community_stats"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_community_stats");
      if (error) throw error;
      return (data || []).map((u: any) => ({
        ...u,
        id: u.user_id,
        missions: Number(u.missions),
        raffles: Number(u.raffles),
        raffle_wins: Number(u.raffle_wins),
        activities: Number(u.activities),
        promos: Number(u.promos),
        checkins: Number(u.checkins),
        transfers: Number(u.transfers),
        redeems: Number(u.redeems),
        hackathons: Number(u.hackathons),
        hackathon_wins: Number(u.hackathon_wins || 0),
        engagement: Number(u.engagement),
      }));
    },
    staleTime: 60000, // cache for 1 minute
  });
}

export function useWeeklyMVP() {
  return useQuery({
    queryKey: ["weekly_mvp"],
    queryFn: async () => {
      const { data: allMvps } = await supabase
        .from("weekly_mvps")
        .select("*")
        .order("week_start", { ascending: false })
        .limit(20);

      if (!allMvps || allMvps.length === 0) return { current: null, history: [] };

      const current = allMvps[0];

      // History: all past MVPs whose user_id differs from current, deduplicated
      const seenUsers = new Set<string>();
      const history: any[] = [];
      for (let i = 1; i < allMvps.length; i++) {
        const mvp = allMvps[i];
        if (mvp.user_id !== current.user_id && !seenUsers.has(mvp.user_id)) {
          seenUsers.add(mvp.user_id);
          history.push(mvp);
        }
      }

      // Batch fetch users
      const uniqueIds = [...new Set([current.user_id, ...history.map((m: any) => m.user_id)])];
      const { data: users } = await supabase.from("users").select("id, first_name, last_name, username, photo_url, last_active").in("id", uniqueIds);
      const userMap: Record<string, any> = {};
      (users || []).forEach((u: any) => { userMap[u.id] = u; });

      return {
        current: { ...current, user: userMap[current.user_id] },
        history: history.slice(0, 5).map((m: any) => ({ ...m, user: userMap[m.user_id] })),
      };
    },
  });
}

export function useFeaturedDreamer() {
  return useQuery({
    queryKey: ["featured_dreamer"],
    queryFn: async () => {
      const today = new Date();
      const dayOfWeek = today.getDay();
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - dayOfWeek);
      const weekStartStr = weekStart.toISOString().split("T")[0];

      // Server picks (and persists) the week's featured dreamer and returns
      // only public columns. Verified caller required.
      const { data: featured } = await supabase.rpc("ensure_featured_dreamer", {
        p_init_data: getInitData(),
        p_week_start: weekStartStr,
      });
      return Array.isArray(featured) ? (featured[0] ?? null) : (featured ?? null);
    },
  });
}

export function useCommunityMilestones() {
  return useQuery({
    queryKey: ["community_milestones"],
    queryFn: async () => {
      const { count: totalUsers } = await supabase.from("users").select("id", { count: "exact", head: true });
      const { count: totalCheckins } = await supabase.from("daily_checkins").select("*", { count: "exact", head: true });
      const { count: totalActivities } = await supabase.from("activity_logs").select("*", { count: "exact", head: true });
      const { count: totalTransfers } = await supabase.from("transactions").select("*", { count: "exact", head: true }).eq("type", "transfer_out");
      const { count: totalMissions } = await supabase.from("mission_completions").select("*", { count: "exact", head: true }).eq("status", "approved");
      const { count: totalRaffles } = await supabase.from("raffle_entries").select("*", { count: "exact", head: true });
      const { count: totalContributions } = await supabase.from("support_contributions").select("*", { count: "exact", head: true }).eq("status", "approved");

      // Get total Naira contributed
      const { data: contribData } = await supabase.from("support_contributions").select("amount").eq("status", "approved");
      const totalNaira = (contribData || []).reduce((sum: number, c: any) => sum + c.amount, 0);

      return {
        users: { current: totalUsers ?? 0, target: Math.ceil((totalUsers ?? 0) / 50) * 50 || 50 },
        checkins: { current: totalCheckins ?? 0, target: Math.ceil((totalCheckins ?? 0) / 500) * 500 || 500 },
        activities: { current: totalActivities ?? 0, target: Math.ceil((totalActivities ?? 0) / 200) * 200 || 200 },
        transfers: { current: totalTransfers ?? 0, target: Math.ceil((totalTransfers ?? 0) / 100) * 100 || 100 },
        missions: { current: totalMissions ?? 0, target: Math.ceil((totalMissions ?? 0) / 50) * 50 || 50 },
        raffles: { current: totalRaffles ?? 0, target: Math.ceil((totalRaffles ?? 0) / 100) * 100 || 100 },
        contributions: { current: totalContributions ?? 0, target: Math.ceil((totalContributions ?? 0) / 50) * 50 || 50 },
        naira_raised: { current: totalNaira, target: Math.ceil(totalNaira / 100000) * 100000 || 100000 },
      };
    },
  });
}

export function useLiveTicker() {
  return useQuery({
    queryKey: ["live_ticker"],
    queryFn: async () => {
      const { data: recent } = await supabase
        .from("transactions")
        .select("user_id, type, amount, description, created_at")
        .order("created_at", { ascending: false })
        .limit(15);
      if (!recent || recent.length === 0) return [];

      // Batch fetch users
      const userIds = [...new Set(recent.map((t: any) => t.user_id))];
      const { data: users } = await supabase.from("users").select("id, first_name").in("id", userIds);
      const userMap: Record<string, string> = {};
      (users || []).forEach((u: any) => { userMap[u.id] = u.first_name; });

      return recent.map((t: any) => {
        const name = userMap[t.user_id] || "Someone";
        let text = "";
        if (t.type === "checkin") text = `${name} checked in`;
        else if (t.type === "earn") text = `${name} earned ${Math.abs(t.amount)} DR`;
        else if (t.type === "transfer_out") text = `${name} sent DR`;
        else if (t.type === "transfer_in") text = `${name} received DR`;
        else if (t.type === "raffle_entry") text = `${name} entered a raffle`;
        else if (t.type === "raffle_win") text = `${name} won a raffle! 🎉`;
        else if (t.type === "mission") text = t.amount > 0 ? `${name} completed a mission` : `${name} unlocked a mission`;
        else if (t.type === "promo") text = `${name} claimed a promo`;
        else if (t.type === "redeem") text = `${name} redeemed DR`;
        else text = `${name} — ${t.description}`;
        return { text, date: t.created_at, id: t.user_id + t.created_at };
      }).filter((f: any) => f.text);
    },
    staleTime: 15000,
    refetchInterval: 30000,
  });
}

// ============================================================
// INACTIVITY PENALTY
// ============================================================

export function useInactivityCheck() {
  const { dbUser, refreshUser } = useUser();

  useEffect(() => {
    if (!dbUser?.id) return;
    const key = `inactivity_check_${new Date().toISOString().split("T")[0]}`;
    if (localStorage.getItem(key)) return;

    const check = async () => {
      const { data, error } = await supabase.rpc("apply_inactivity_penalty", {
        p_init_data: getInitData(),
      });
      if (error) return;
      localStorage.setItem(key, "checked");
      if (data?.penalty > 0) {
        refreshUser();
      }
      // Send Telegram warning for 30-day inactive users
      if (data?.warning === "30_day_warning" && dbUser.telegram_id) {
        supabase.functions.invoke("send-notification", {
          body: {
            initData: getInitData(),
            telegram_id: dbUser.telegram_id,
            message: `🚨 <b>Account Warning!</b>\n\nYou've been inactive for ${data.days_inactive} days.\n\n-${data.penalty} DR has been deducted.\n\nYour account may be flagged for deletion if you remain inactive. Open the app and check in now!`,
          },
        }).catch(() => {});
      }
    };

    check();
  }, [dbUser?.id]);
}

// ============================================================
// BIRTHDAYS
// ============================================================

export function useSetBirthday() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (birthday: string | null) => {
      if (!dbUser) throw new Error("Not logged in");
      const { error } = await supabase.rpc("set_my_birthday", {
        p_init_data: getInitData(),
        p_birthday: birthday,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["todays_birthdays"] });
    },
  });
}

export function useSaveBankDetails() {
  const { dbUser, refreshUser } = useUser();

  return useMutation({
    mutationFn: async ({ bank_name, account_number, account_name }: { bank_name: string; account_number: string; account_name: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { error } = await supabase.rpc("save_my_bank_details", {
        p_init_data: getInitData(),
        p_bank_name: bank_name,
        p_account_number: account_number,
        p_account_name: account_name,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refreshUser();
    },
  });
}

export function useTodaysBirthdays() {
  return useQuery({
    queryKey: ["todays_birthdays"],
    queryFn: async () => {
      const today = new Date();
      const month = today.getMonth() + 1;
      const day = today.getDate();
      // Supabase doesn't support EXTRACT in filters, so fetch all users with birthdays and filter client-side
      const { data, error } = await supabase
        .from("users")
        .select("id, first_name, last_name, username, photo_url, birthday, last_active")
        .not("birthday", "is", null);
      if (error) throw error;
      return (data || []).filter((u: any) => {
        const bday = new Date(u.birthday);
        return bday.getMonth() + 1 === month && bday.getDate() === day;
      });
    },
    refetchInterval: 60000,
  });
}

export function useUserProfile(userId: string | null) {
  return useQuery({
    queryKey: ["user_profile", userId],
    queryFn: async () => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("users")
        .select("id, first_name, last_name, username, photo_url, balance, total_earned, streak, status, state_id, created_at, last_active, birthday")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      // Get state name
      let stateName = null;
      if (data.state_id) {
        const { data: state } = await supabase
          .from("states")
          .select("name")
          .eq("id", data.state_id)
          .maybeSingle();
        stateName = state?.name;
      }
      // Get referral count
      const { count: referralCount } = await supabase
        .from("referrals")
        .select("*", { count: "exact", head: true })
        .eq("referrer_id", data.id);
      // Get achievements
      const { data: achievements } = await supabase
        .from("user_achievements")
        .select("*, achievement:achievement_id(name, icon, description)")
        .eq("user_id", data.id);
      return { ...data, state_name: stateName, referral_count: referralCount ?? 0, achievements: achievements || [] };
    },
    enabled: !!userId,
  });
}

// ============================================================
// TOKEN SUPPLY
// ============================================================

export function useTokenSupply() {
  return useQuery({
    queryKey: ["token_supply"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("token_supply")
        .select("*")
        .eq("id", 1)
        .single();
      if (error) throw error;
      return data;
    },
    refetchInterval: 30000,
  });
}

export function useAdminAuditLog() {
  return useQuery({
    queryKey: ["admin_audit_log"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("admin_audit_log")
        .select("*, users!admin_audit_log_admin_id_fkey(first_name, username)")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data;
    },
  });
}

// ============================================================
// ACTIVITIES
// ============================================================

export function useActivities() {
  return useQuery({
    queryKey: ["activities"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("activities")
        .select("*")
        .eq("is_active", true)
        .order("date", { ascending: false });
      if (error) throw error;
      // Batch fetch participant counts
      const actIds = (data || []).map((a: any) => a.id);
      const { data: logs } = actIds.length > 0
        ? await supabase.from("activity_logs").select("activity_id").in("activity_id", actIds)
        : { data: [] };
      const countMap: Record<string, number> = {};
      (logs || []).forEach((l: any) => { countMap[l.activity_id] = (countMap[l.activity_id] || 0) + 1; });
      const withCounts = (data || []).map((act: any) => ({ ...act, participant_count: countMap[act.id] || 0 }));
      return withCounts;
    },
  });
}

export function useAllActivitiesAdmin() {
  return useQuery({
    queryKey: ["admin_activities"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("activities")
        .select("*")
        .order("date", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useUserActivityLogs() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["activity_logs", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase
        .from("activity_logs")
        .select("activity_id, proof_status")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      // Only count approved or not_required as "logged"
      return data
        .filter((log) => log.proof_status === "approved" || log.proof_status === "not_required")
        .map((log) => log.activity_id);
    },
    enabled: !!dbUser,
  });
}

export function useActivityParticipants(activityId: string | null) {
  return useQuery({
    queryKey: ["activity_participants", activityId],
    queryFn: async () => {
      if (!activityId) return [];
      const { data, error } = await supabase
        .from("activity_logs")
        .select("*")
        .eq("activity_id", activityId)
        .order("logged_at", { ascending: false });
      if (error) throw error;
      const withUsers = await Promise.all(
        (data || []).map(async (log: any) => {
          const { data: user } = await supabase
            .from("users")
            .select("first_name, last_name, username")
            .eq("id", log.user_id)
            .maybeSingle();
          return { ...log, user };
        })
      );
      return withUsers;
    },
    enabled: !!activityId,
  });
}

export function useLogActivity() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ code, proofUrl }: { code: string; proofUrl?: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("log_activity", {
        p_init_data: getInitData(),
        p_code: code,
        p_proof_url: proofUrl || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["activity_logs"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// DAILY CHECK-IN
// ============================================================

export function useTodayCheckin() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["checkin_today", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return false;
      const today = new Date().toISOString().split("T")[0];
      const { data, error } = await supabase
        .from("daily_checkins")
        .select("id")
        .eq("user_id", dbUser.id)
        .eq("check_in_date", today)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
    enabled: !!dbUser,
  });
}

export function usePerformCheckin() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("perform_daily_checkin", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["checkin_today"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// HACKATHONS
// ============================================================

export function useHackathons() {
  return useQuery({
    queryKey: ["hackathons"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hackathons")
        .select("*")
        .eq("is_active", true)
        .order("start_date", { ascending: true });
      if (error) throw error;
      return data;
    },
  });
}

export function useUserHackathonRegistrations() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["hackathon_registrations", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase
        .from("hackathon_registrations")
        .select("hackathon_id")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      return data.map((r) => r.hackathon_id);
    },
    enabled: !!dbUser,
  });
}

export function useRegisterHackathon() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (hackathonId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("register_hackathon", {
        p_init_data: getInitData(),
        p_hackathon_id: hackathonId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["hackathon_registrations"] });
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// RAFFLES
// ============================================================

export function useRaffles(includeArchived = false) {
  return useQuery({
    queryKey: ["raffles", includeArchived],
    queryFn: async () => {
      let query = supabase.from("raffles").select("*");
      if (!includeArchived) query = query.eq("is_active", true);
      const { data, error } = await query.order("created_at", { ascending: false });
      if (error) throw error;
      // Batch fetch winner names and entry counts
      const raffleIds = (data || []).map((r: any) => r.id);
      const winnerIds = (data || []).filter((r: any) => r.winner_id).map((r: any) => r.winner_id);

      const [entriesRes, winnersRes] = await Promise.all([
        raffleIds.length > 0 ? supabase.from("raffle_entries").select("raffle_id").in("raffle_id", raffleIds) : { data: [] },
        winnerIds.length > 0 ? supabase.from("users").select("id, first_name, username").in("id", winnerIds) : { data: [] },
      ]);

      // Count entries per raffle
      const entryCounts: Record<string, number> = {};
      (entriesRes.data || []).forEach((e: any) => { entryCounts[e.raffle_id] = (entryCounts[e.raffle_id] || 0) + 1; });

      const winnerMap: Record<string, any> = {};
      (winnersRes.data || []).forEach((w: any) => { winnerMap[w.id] = w; });

      return (data || []).map((r: any) => ({
        ...r,
        winner: r.winner_id ? winnerMap[r.winner_id] || null : null,
        entry_count: entryCounts[r.id] || 0,
      }));
    },
  });
}

export function useAllRafflesAdmin() {
  return useQuery({
    queryKey: ["admin_raffles"],
    queryFn: async () => {
      const { data, error } = await supabase.from("raffles").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      const raffleIds = (data || []).map((r: any) => r.id);
      const winnerIds = (data || []).filter((r: any) => r.winner_id).map((r: any) => r.winner_id);
      const [entriesRes, winnersRes] = await Promise.all([
        raffleIds.length > 0 ? supabase.from("raffle_entries").select("raffle_id").in("raffle_id", raffleIds) : { data: [] },
        winnerIds.length > 0 ? supabase.from("users").select("id, first_name, username").in("id", winnerIds) : { data: [] },
      ]);
      const entryCounts: Record<string, number> = {};
      (entriesRes.data || []).forEach((e: any) => { entryCounts[e.raffle_id] = (entryCounts[e.raffle_id] || 0) + 1; });
      const winnerMap: Record<string, any> = {};
      (winnersRes.data || []).forEach((w: any) => { winnerMap[w.id] = w; });
      return (data || []).map((r: any) => ({ ...r, winner: r.winner_id ? winnerMap[r.winner_id] || null : null, entry_count: entryCounts[r.id] || 0 }));
    },
  });
}

export function useAllHackathonsAdmin() {
  return useQuery({
    queryKey: ["admin_hackathons"],
    queryFn: async () => {
      const { data, error } = await supabase.from("hackathons").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useRaffleEntries(raffleId: string | null) {
  return useQuery({
    queryKey: ["raffle_entries", raffleId],
    queryFn: async () => {
      if (!raffleId) return [];
      const { data, error } = await supabase
        .from("raffle_entries")
        .select("*")
        .eq("raffle_id", raffleId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      // Fetch user info for each entry
      const withUsers = await Promise.all(
        (data || []).map(async (e: any) => {
          const { data: user } = await supabase
            .from("users")
            .select("first_name, last_name, username")
            .eq("id", e.user_id)
            .maybeSingle();
          return { ...e, user };
        })
      );
      return withUsers;
    },
    enabled: !!raffleId,
  });
}

export function useUserRaffleEntries() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["user_raffle_entries", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase
        .from("raffle_entries")
        .select("raffle_id")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      return data.map((r) => r.raffle_id);
    },
    enabled: !!dbUser,
  });
}

export function useEnterRaffle() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (raffleId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("enter_raffle", {
        p_init_data: getInitData(),
        p_raffle_id: raffleId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["user_raffle_entries"] });
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
      queryClient.invalidateQueries({ queryKey: ["raffle_entries"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useCreateRaffle() {
  const queryClient = useQueryClient();
  const { dbUser } = useUser();

  return useMutation({
    mutationFn: async (raffle: { title: string; description?: string; entry_fee: number; end_date: string; max_entries?: number }) => {
      const { data, error } = await supabase.rpc("admin_create_raffle", {
        p_init_data: getInitData(),
        p_title: raffle.title,
        p_entry_fee: raffle.entry_fee,
        p_end_date: raffle.end_date,
        p_description: raffle.description ?? null,
        p_max_entries: raffle.max_entries ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
    },
  });
}

export function useDeleteRaffle() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (raffleId: string) => {
      const { error } = await supabase.rpc("admin_deactivate_raffle", {
        p_init_data: getInitData(),
        p_id: raffleId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
    },
  });
}

export function useUpdateRaffle() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title, description, entry_fee, end_date, max_entries }: { id: string; title?: string; description?: string; entry_fee?: number; end_date?: string; max_entries?: number | null }) => {
      const { data, error } = await supabase.rpc("admin_update_raffle", {
        p_init_data: getInitData(),
        p_id: id,
        p_title: title ?? null,
        p_description: description ?? null,
        p_entry_fee: entry_fee ?? null,
        p_end_date: end_date ?? null,
        p_max_entries: max_entries ?? null,
        p_clear_max_entries: max_entries === null,
      });
      if (error) throw error;
      const result = data as { success: boolean; error?: string } | null;
      if (!result?.success) throw new Error(result?.error || "Failed to update raffle");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
      queryClient.invalidateQueries({ queryKey: ["admin_raffles"] });
    },
  });
}

export function useUnarchiveRaffle() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (raffleId: string) => {
      const { error } = await supabase.rpc("admin_reactivate_raffle", {
        p_init_data: getInitData(),
        p_id: raffleId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
    },
  });
}

export function useArchiveHackathon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_update_hackathon", { p_init_data: getInitData(), p_id: id, p_is_active: false });
      if (error) throw error;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["hackathons"] }); },
  });
}

export function useUnarchiveHackathon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_update_hackathon", { p_init_data: getInitData(), p_id: id, p_is_active: true });
      if (error) throw error;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["hackathons"] }); },
  });
}

export function useArchiveMagicBox() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_archive_magic_box", { p_init_data: getInitData(), p_id: id });
      if (error) throw error;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["magic_boxes"] }); queryClient.invalidateQueries({ queryKey: ["admin_magic_boxes"] }); },
  });
}

export function useDrawRaffleWinner() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (raffleId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("draw_raffle_winner", {
        p_init_data: getInitData(),
        p_raffle_id: raffleId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["raffles"] });
      queryClient.invalidateQueries({ queryKey: ["raffle_entries"] });
    },
  });
}

// ============================================================
// STREAK INSURANCE
// ============================================================

// ============================================================
// PROMO CODES
// ============================================================

export function useClaimPromoCode() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (code: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("claim_promo_code", {
        p_init_data: getInitData(),
        p_code: code,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useAllPromoCodes() {
  return useQuery({
    queryKey: ["admin_promo_codes"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("promo_codes")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      // Fetch claimed_by user info
      const withUsers = await Promise.all(
        (data || []).map(async (p: any) => {
          if (p.claimed_by) {
            const { data: user } = await supabase
              .from("users")
              .select("first_name, username")
              .eq("id", p.claimed_by)
              .maybeSingle();
            return { ...p, claimed_user: user };
          }
          return { ...p, claimed_user: null };
        })
      );
      return withUsers;
    },
  });
}

export function useCreatePromoCode() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ code, reward, description }: { code: string; reward: number; description?: string }) => {
      const { data, error } = await supabase.rpc("admin_create_promo_code", {
        p_init_data: getInitData(),
        p_code: code,
        p_reward: reward,
        p_description: description ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_promo_codes"] });
    },
  });
}

export function useGeneratePromoCodes() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ count, reward, description }: { count: number; reward: number; description?: string }) => {
      const { data, error } = await supabase.rpc("admin_generate_promo_codes", {
        p_init_data: getInitData(),
        p_count: count,
        p_reward: reward,
        p_description: description ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_promo_codes"] });
    },
  });
}

export function useDeletePromoCode() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_delete_promo_code", {
        p_init_data: getInitData(),
        p_id: id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_promo_codes"] });
    },
  });
}

// ============================================================
// STREAK INSURANCE
// ============================================================

export function useBuyStreakInsurance() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("buy_streak_insurance", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useFreezeStreak() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (days: number) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("freeze_streak", {
        p_init_data: getInitData(),
        p_days: days,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function getFreezeCost(days: number): number {
  let cost = 0;
  for (let i = 1; i <= days; i++) {
    if (i <= 3) cost += 50;
    else if (i <= 7) cost += 100;
    else if (i <= 14) cost += 150;
    else cost += 2000;
  }
  return cost;
}

// ============================================================
// TRANSACTIONS
// ============================================================

export function useTransactions(limit?: number, typeFilter?: string) {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["transactions", dbUser?.id, limit, typeFilter],
    queryFn: async () => {
      if (!dbUser) return [];
      let query = supabase
        .from("transactions")
        .select("*")
        .eq("user_id", dbUser.id)
        .order("created_at", { ascending: false });
      if (typeFilter && typeFilter !== "all") {
        query = query.eq("type", typeFilter);
      }
      if (limit) query = query.limit(limit);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
  });
}

// ============================================================
// TRANSFER
// ============================================================

export function useTransferDR() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ recipientUsername, amount, note }: { recipientUsername: string; amount: number; note?: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("transfer_dr", {
        p_init_data: getInitData(),
        p_recipient_username: recipientUsername,
        p_amount: amount,
        p_note: note || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// ACCOUNT RESCUE (5-day deletion watch for 0-DR inactive members)
// ============================================================

export interface AtRiskAccount {
  watch_id: string;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  photo_url: string | null;
  state: string | null;
  balance: number;
  rescued_dr: number;
  delete_after: string;
  is_me: boolean;
}

export function useAccountsAtRisk() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["accounts-at-risk"],
    enabled: !!dbUser?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_accounts_at_risk", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return (data || []) as AtRiskAccount[];
    },
    refetchInterval: 60000,
  });
}

export function useRescueTransfer() {
  const { refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ watchId, amount }: { watchId: string; amount: number }) => {
      const { data, error } = await supabase.rpc("rescue_transfer", {
        p_init_data: getInitData(),
        p_watch_id: watchId,
        p_amount: amount,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["accounts-at-risk"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// LEADERBOARD
// ============================================================

export function useLeaderboard(limit = 20) {
  return useQuery({
    queryKey: ["leaderboard", limit],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_leaderboard", { p_limit: limit });
      if (error) throw error;
      return data;
    },
    refetchInterval: 15000,
  });
}

// ============================================================
// MISSIONS
// ============================================================

export function useMissions() {
  return useQuery({
    queryKey: ["missions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("missions")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useAllMissionsAdmin() {
  return useQuery({
    queryKey: ["admin_missions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("missions")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useUserMissionCompletions() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["mission_completions", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return { ids: [] as string[], statuses: {} as Record<string, string> };
      const { data, error } = await supabase
        .from("mission_completions")
        .select("mission_id, status")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      const ids = (data || []).map((c) => c.mission_id);
      const statuses: Record<string, string> = {};
      (data || []).forEach((c) => { statuses[c.mission_id] = c.status; });
      return { ids, statuses };
    },
    enabled: !!dbUser,
  });
}

export function useCompleteMission() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ missionId, code, note }: { missionId: string; code?: string; note?: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("complete_mission", {
        p_init_data: getInitData(),
        p_mission_id: missionId,
        p_code: code || null,
        p_note: note || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["mission_completions"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

export function useUserMissionUnlocks() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["mission_unlocks", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase
        .from("mission_unlocks")
        .select("mission_id")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      return data.map((u) => u.mission_id);
    },
    enabled: !!dbUser,
  });
}

export function useUnlockMission() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (missionId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("unlock_mission", {
        p_init_data: getInitData(),
        p_mission_id: missionId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["mission_unlocks"] });
      queryClient.invalidateQueries({ queryKey: ["missions"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useSubmitMissionProof() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ missionId, proofUrl }: { missionId: string; proofUrl: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("submit_mission_proof", {
        p_init_data: getInitData(),
        p_mission_id: missionId,
        p_proof_url: proofUrl,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mission_completions"] });
    },
  });
}

export function usePendingMissionSubmissions() {
  return useQuery({
    queryKey: ["pending_mission_submissions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mission_completions")
        .select("*")
        .eq("status", "pending")
        .order("completed_at", { ascending: false });
      if (error) throw error;
      // Fetch user and mission info
      const withDetails = await Promise.all(
        (data || []).map(async (c: any) => {
          const { data: user } = await supabase.from("users").select("first_name, last_name, username, telegram_id").eq("id", c.user_id).maybeSingle();
          const { data: mission } = await supabase.from("missions").select("title, reward").eq("id", c.mission_id).maybeSingle();
          return { ...c, user, mission };
        })
      );
      return withDetails;
    },
  });
}

export function useApproveMissionSubmission() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (completionId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("approve_mission_submission", {
        p_init_data: getInitData(),
        p_completion_id: completionId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending_mission_submissions"] });
      queryClient.invalidateQueries({ queryKey: ["mission_completions"] });
      queryClient.invalidateQueries({ queryKey: ["admin_users"] });
    },
  });
}

export function useRejectMissionSubmission() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (completionId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("reject_mission_submission", {
        p_init_data: getInitData(),
        p_completion_id: completionId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending_mission_submissions"] });
      queryClient.invalidateQueries({ queryKey: ["mission_completions"] });
    },
  });
}

export function useCreateMission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (mission: { title: string; description?: string; category: string; reward: number; unlock_fee: number; completion_code?: string; expires_at?: string }) => {
      const { data, error } = await supabase.rpc("admin_create_mission", {
        p_init_data: getInitData(),
        p_title: mission.title,
        p_category: mission.category,
        p_reward: mission.reward,
        p_description: mission.description ?? null,
        p_unlock_fee: mission.unlock_fee ?? 0,
        p_completion_code: mission.completion_code ?? null,
        p_expires_at: mission.expires_at ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["missions"] });
      queryClient.invalidateQueries({ queryKey: ["admin_missions"] });
    },
  });
}

export function useUpdateMission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title, description, reward, unlock_fee, completion_code, expires_at }: { id: string; title?: string; description?: string; reward?: number; unlock_fee?: number; completion_code?: string; expires_at?: string | null }) => {
      const { error } = await supabase.rpc("admin_update_mission", {
        p_init_data: getInitData(),
        p_id: id,
        p_title: title ?? null,
        p_description: description ?? null,
        p_reward: reward ?? null,
        p_unlock_fee: unlock_fee ?? null,
        p_completion_code: completion_code ?? null,
        p_expires_at: expires_at ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["missions"] });
      queryClient.invalidateQueries({ queryKey: ["admin_missions"] });
    },
  });
}

export function useDeleteMission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (missionId: string) => {
      const { error } = await supabase.rpc("admin_set_mission_active", {
        p_init_data: getInitData(),
        p_id: missionId,
        p_is_active: false,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["missions"] });
      queryClient.invalidateQueries({ queryKey: ["admin_missions"] });
    },
  });
}

export function useUnarchiveMission() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (missionId: string) => {
      const { error } = await supabase.rpc("admin_set_mission_active", {
        p_init_data: getInitData(),
        p_id: missionId,
        p_is_active: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["missions"] });
      queryClient.invalidateQueries({ queryKey: ["admin_missions"] });
    },
  });
}

export function useMissionParticipants(missionId: string | null) {
  return useQuery({
    queryKey: ["mission_participants", missionId],
    queryFn: async () => {
      if (!missionId) return { unlocked: [], completed: [] };
      // Fetch unlocks
      const { data: unlocks, error: uErr } = await supabase
        .from("mission_unlocks")
        .select("*")
        .eq("mission_id", missionId)
        .order("created_at", { ascending: false });
      if (uErr) throw uErr;
      // Fetch completions
      const { data: completions, error: cErr } = await supabase
        .from("mission_completions")
        .select("*")
        .eq("mission_id", missionId)
        .order("completed_at", { ascending: false });
      if (cErr) throw cErr;
      const completedUserIds = new Set((completions || []).map((c: any) => c.user_id));
      // Fetch user info for all unique user IDs
      const allUserIds = [...new Set([...(unlocks || []).map((u: any) => u.user_id), ...(completions || []).map((c: any) => c.user_id)])];
      const userMap: Record<string, any> = {};
      await Promise.all(
        allUserIds.map(async (uid) => {
          const { data: user } = await supabase
            .from("users")
            .select("first_name, last_name, username")
            .eq("id", uid)
            .maybeSingle();
          if (user) userMap[uid] = user;
        })
      );
      return {
        unlocked: (unlocks || []).map((u: any) => ({
          ...u,
          user: userMap[u.user_id],
          completed: completedUserIds.has(u.user_id),
        })),
        completed: (completions || []).map((c: any) => ({ ...c, user: userMap[c.user_id] })),
      };
    },
    enabled: !!missionId,
  });
}

// ============================================================
// REFERRALS
// ============================================================

export function useProcessReferral() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (referralCode: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("process_referral", {
        p_init_data: getInitData(),
        p_referral_code: referralCode,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useUserReferralCount() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["referral_count", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return 0;
      const { count, error } = await supabase
        .from("referrals")
        .select("*", { count: "exact", head: true })
        .eq("referrer_id", dbUser.id);
      if (error) throw error;
      return count ?? 0;
    },
    enabled: !!dbUser,
  });
}

export function useAllReferrals() {
  return useQuery({
    queryKey: ["admin_referrals"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("referrals")
        .select(`
          id,
          created_at,
          referrer:referrer_id(id, first_name, last_name, username),
          referred:referred_id(id, first_name, last_name, username)
        `)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useReferredBy() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["referred_by", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return null;
      const { data, error } = await supabase
        .from("referrals")
        .select("referrer_id")
        .eq("referred_id", dbUser.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      // Fetch referrer's name
      const { data: referrer, error: userError } = await supabase
        .from("users")
        .select("first_name, last_name, username")
        .eq("id", data.referrer_id)
        .single();
      if (userError) throw userError;
      return referrer;
    },
    enabled: !!dbUser,
  });
}

// ============================================================
// ACHIEVEMENTS
// ============================================================

export function useAchievements() {
  return useQuery({
    queryKey: ["achievements"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("achievements")
        .select("*")
        .order("condition_value", { ascending: true });
      if (error) throw error;
      return data;
    },
  });
}

export function useUserAchievements() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["user_achievements", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase
        .from("user_achievements")
        .select("achievement_id")
        .eq("user_id", dbUser.id);
      if (error) throw error;
      return data.map((a) => a.achievement_id);
    },
    enabled: !!dbUser,
  });
}

export function useCheckAchievements() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("check_achievements", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["user_achievements"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

// ============================================================
// REDEMPTION CATEGORIES (admin-editable costs)
// ============================================================

export function useRedemptionCategories() {
  return useQuery({
    queryKey: ["redemption_categories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("redemption_categories")
        .select("*")
        .order("id");
      if (error) throw error;
      return data;
    },
  });
}

export function useUpdateRedemptionCategory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, cost, description, is_active }: { id: string; cost?: number; description?: string; is_active?: boolean }) => {
      const { error } = await supabase.rpc("admin_update_redemption_category", {
        p_init_data: getInitData(),
        p_id: id,
        p_cost: cost ?? null,
        p_description: description ?? null,
        p_is_active: is_active ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["redemption_categories"] });
    },
  });
}

// ============================================================
// MENTORS
// ============================================================

export function useMentors() {
  return useQuery({
    queryKey: ["mentors"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mentors")
        .select("*")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return data;
    },
  });
}

export function useAllMentors() {
  return useQuery({
    queryKey: ["all_mentors"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mentors")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useCreateMentor() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (mentor: { name: string; specialty: string; contact_info: string }) => {
      const { data, error } = await supabase.rpc("admin_create_mentor", {
        p_init_data: getInitData(),
        p_name: mentor.name,
        p_specialty: mentor.specialty,
        p_contact_info: mentor.contact_info,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mentors"] });
      queryClient.invalidateQueries({ queryKey: ["all_mentors"] });
    },
  });
}

export function useUpdateMentor() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, name, specialty, contact_info, is_active }: { id: string; name?: string; specialty?: string; contact_info?: string; is_active?: boolean }) => {
      const { data, error } = await supabase.rpc("admin_update_mentor", {
        p_init_data: getInitData(),
        p_id: id,
        p_name: name ?? null,
        p_specialty: specialty ?? null,
        p_contact_info: contact_info ?? null,
        p_is_active: is_active ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mentors"] });
      queryClient.invalidateQueries({ queryKey: ["all_mentors"] });
    },
  });
}

export function useDeleteMentor() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_delete_mentor", {
        p_init_data: getInitData(),
        p_id: id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mentors"] });
      queryClient.invalidateQueries({ queryKey: ["all_mentors"] });
    },
  });
}

// ============================================================
// ADS
// ============================================================

export function useActiveAds() {
  return useQuery({
    queryKey: ["ads"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ads")
        .select("*")
        .eq("is_active", true)
        .order("display_order")
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });
}

export function useAllAds() {
  return useQuery({
    queryKey: ["all_ads"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ads")
        .select("*")
        .order("display_order")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useCreateAd() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (ad: { title: string; body: string; cta_label: string; cta_url: string; display_order: number }) => {
      const { data, error } = await supabase.rpc("admin_create_ad", {
        p_init_data: getInitData(),
        p_title: ad.title,
        p_body: ad.body,
        p_cta_label: ad.cta_label,
        p_cta_url: ad.cta_url,
        p_display_order: ad.display_order,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ads"] });
      queryClient.invalidateQueries({ queryKey: ["all_ads"] });
    },
  });
}

export function useUpdateAd() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title, body, cta_label, cta_url, is_active, display_order }: { id: string; title?: string; body?: string; cta_label?: string; cta_url?: string; is_active?: boolean; display_order?: number }) => {
      const { data, error } = await supabase.rpc("admin_update_ad", {
        p_init_data: getInitData(),
        p_id: id,
        p_title: title ?? null,
        p_body: body ?? null,
        p_cta_label: cta_label ?? null,
        p_cta_url: cta_url ?? null,
        p_is_active: is_active ?? null,
        p_display_order: display_order ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ads"] });
      queryClient.invalidateQueries({ queryKey: ["all_ads"] });
    },
  });
}

export function useDeleteAd() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_delete_ad", {
        p_init_data: getInitData(),
        p_id: id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ads"] });
      queryClient.invalidateQueries({ queryKey: ["all_ads"] });
    },
  });
}

// ============================================================
// REDEMPTIONS
// ============================================================

export function useSubmitRedemption() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      category,
      amount,
      details,
    }: {
      category: string;
      amount: number;
      details: Record<string, unknown>;
    }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("submit_redemption", {
        p_init_data: getInitData(),
        p_category: category,
        p_amount: amount,
        p_details: details,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

// ============================================================
// USER REDEMPTION HISTORY
// ============================================================

export function useUserRedemptions() {
  const { dbUser } = useUser();
  return useQuery({
    queryKey: ["user_redemptions", dbUser?.id],
    queryFn: async () => {
      if (!dbUser) return [];
      const { data, error } = await supabase.rpc("get_user_redemptions", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    enabled: !!dbUser,
  });
}

// ============================================================
// ADMIN: Create Activity
// ============================================================

export function useCreateActivity() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (activity: {
      title: string;
      description?: string;
      category: string;
      date: string;
      reward: number;
      code: string;
      max_participants?: number;
      code_required?: boolean;
      proof_required?: boolean;
    }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("admin_create_activity", {
        p_init_data: getInitData(),
        p_title: activity.title,
        p_category: activity.category,
        p_date: activity.date,
        p_reward: activity.reward,
        p_code: activity.code,
        p_description: activity.description ?? null,
        p_max_participants: activity.max_participants ?? null,
        p_code_required: activity.code_required ?? true,
        p_proof_required: activity.proof_required ?? false,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
    },
  });
}

// ============================================================
// ADMIN: Update Activity
// ============================================================

export function useUpdateActivity() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title, description, category, date, reward, is_active }: { id: string; title?: string; description?: string; category?: string; date?: string; reward?: number; is_active?: boolean }) => {
      const { data, error } = await supabase.rpc("admin_update_activity", {
        p_init_data: getInitData(),
        p_id: id,
        p_title: title ?? null,
        p_description: description ?? null,
        p_category: category ?? null,
        p_date: date ?? null,
        p_reward: reward ?? null,
        p_is_active: is_active ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
    },
  });
}

// ============================================================
// ADMIN: Delete Activity
// ============================================================

export function useDeleteActivity() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_set_activity_active", {
        p_init_data: getInitData(),
        p_id: id,
        p_is_active: false,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      queryClient.invalidateQueries({ queryKey: ["admin_activities"] });
    },
  });
}

export function useUnarchiveActivity() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_set_activity_active", {
        p_init_data: getInitData(),
        p_id: id,
        p_is_active: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      queryClient.invalidateQueries({ queryKey: ["admin_activities"] });
    },
  });
}

export function useToggleActivityStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase.rpc("admin_set_activity_status", {
        p_init_data: getInitData(),
        p_id: id,
        p_status: status,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activities"] });
      queryClient.invalidateQueries({ queryKey: ["admin_activities"] });
    },
  });
}

// ============================================================
// ADMIN: Create Hackathon
// ============================================================

export function useCreateHackathon() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (hackathon: {
      title: string;
      description?: string;
      start_date: string;
      end_date: string;
      entry_fee: number;
      prize_pool: number;
      max_teams?: number;
      cover_image_url?: string;
    }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("admin_create_hackathon", {
        p_init_data: getInitData(),
        p_title: hackathon.title,
        p_start_date: hackathon.start_date,
        p_end_date: hackathon.end_date,
        p_entry_fee: hackathon.entry_fee,
        p_prize_pool: hackathon.prize_pool,
        p_description: hackathon.description ?? null,
        p_max_teams: hackathon.max_teams ?? null,
        p_cover_image_url: hackathon.cover_image_url ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}

// ============================================================
// ADMIN: Update Hackathon
// ============================================================

export function useUpdateHackathon() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title, description, start_date, end_date, entry_fee, prize_pool, max_teams, status, is_active }: { id: string; title?: string; description?: string; start_date?: string; end_date?: string; entry_fee?: number; prize_pool?: number; max_teams?: number; status?: string; is_active?: boolean }) => {
      const { data, error } = await supabase.rpc("admin_update_hackathon", {
        p_init_data: getInitData(),
        p_id: id,
        p_title: title ?? null,
        p_description: description ?? null,
        p_start_date: start_date ?? null,
        p_end_date: end_date ?? null,
        p_entry_fee: entry_fee ?? null,
        p_prize_pool: prize_pool ?? null,
        p_max_teams: max_teams ?? null,
        p_status: status ?? null,
        p_is_active: is_active ?? null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}

// ============================================================
// ADMIN: Delete Hackathon
// ============================================================

export function useDeleteHackathon() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("admin_delete_hackathon", {
        p_init_data: getInitData(),
        p_id: id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}

export function useHackathonRegistrants(hackathonId: string | null) {
  return useQuery({
    queryKey: ["hackathon_registrants", hackathonId],
    queryFn: async () => {
      if (!hackathonId) return [];
      const { data } = await supabase
        .from("hackathon_registrations")
        .select("user_id")
        .eq("hackathon_id", hackathonId);
      if (!data || data.length === 0) return [];
      const userIds = data.map((r: any) => r.user_id);
      const { data: users } = await supabase
        .from("users")
        .select("id, first_name, last_name, username, photo_url")
        .in("id", userIds);
      return users || [];
    },
    enabled: !!hackathonId,
  });
}

export function useSetHackathonWinner() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ hackathonId, winnerId }: { hackathonId: string; winnerId: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("set_hackathon_winner", {
        p_init_data: getInitData(),
        p_hackathon_id: hackathonId,
        p_winner_id: winnerId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hackathons"] });
      queryClient.invalidateQueries({ queryKey: ["community_stats"] });
    },
  });
}

// ============================================================
// ADMIN: Redemption Requests
// ============================================================

export function useRedemptionRequests() {
  return useQuery({
    queryKey: ["redemption_requests"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("redemption_requests")
        .select("*, users!redemption_requests_user_id_fkey(first_name, last_name, username, telegram_id)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useProcessRedemption() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ requestId, action, notes }: { requestId: string; action: "approved" | "rejected"; notes?: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("process_redemption", {
        p_init_data: getInitData(),
        p_request_id: requestId,
        p_action: action,
        p_notes: notes || null,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["redemption_requests"] });
    },
  });
}

// ============================================================
// ADMIN: User Management
// ============================================================

export function useAllUsers() {
  return useQuery({
    queryKey: ["admin_users"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("users")
        .select("id, telegram_id, first_name, last_name, username, photo_url, language_code, balance, total_earned, streak, last_check_in, is_admin, is_super_admin, admin_permissions, status, created_at, updated_at, referral_code, state_id, last_active, streak_protected_until, birthday, last_penalty_date")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useAdjustBalance() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, amount, reason }: { userId: string; amount: number; reason: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("admin_adjust_balance", {
        p_init_data: getInitData(),
        p_user_id: userId,
        p_amount: amount,
        p_reason: reason,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_users"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    },
  });
}

export function useDeleteUser() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId }: { userId: string }) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("admin_delete_user", {
        p_init_data: getInitData(),
        p_user_id: userId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_users"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
      queryClient.invalidateQueries({ queryKey: ["state_rankings"] });
    },
  });
}

export function useSetUserAccess() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, isAdmin, permissions }: { userId: string; isAdmin: boolean; permissions: string[] }) => {
      const { data, error } = await supabase.rpc("admin_set_user_access", {
        p_init_data: getInitData(),
        p_user_id: userId,
        p_is_admin: isAdmin,
        p_permissions: permissions,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_users"] });
    },
  });
}

// ============================================================
// STATES
// ============================================================

export function useStates() {
  return useQuery({
    queryKey: ["states"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("states")
        .select("*")
        .order("name");
      if (error) throw error;
      return data;
    },
  });
}

export function useStateMembers(stateId: string | null) {
  return useQuery({
    queryKey: ["state_members", stateId],
    queryFn: async () => {
      if (!stateId) return [];
      const { data, error } = await supabase
        .from("users")
        .select("id, first_name, last_name, username, photo_url, balance, total_earned, status, last_active")
        .eq("state_id", stateId)
        .order("balance", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!stateId,
  });
}

export function useStateRankings() {
  return useQuery({
    queryKey: ["state_rankings"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_state_rankings");
      if (error) throw error;
      return data;
    },
    refetchInterval: 30000,
  });
}

export function useJoinState() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (stateId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("join_state", {
        p_init_data: getInitData(),
        p_state_id: stateId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["state_rankings"] });
      queryClient.invalidateQueries({ queryKey: ["state_members"] });
    },
  });
}

export function useLeaveState() {
  const { dbUser, refreshUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("leave_state", {
        p_init_data: getInitData(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      refreshUser();
      queryClient.invalidateQueries({ queryKey: ["state_rankings"] });
      queryClient.invalidateQueries({ queryKey: ["state_members"] });
    },
  });
}

export function useCreateState() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await supabase.rpc("admin_create_state", {
        p_init_data: getInitData(),
        p_name: name,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["states"] });
      queryClient.invalidateQueries({ queryKey: ["state_rankings"] });
    },
  });
}

export function useDeleteState() {
  const { dbUser } = useUser();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (stateId: string) => {
      if (!dbUser) throw new Error("Not logged in");
      const { data, error } = await supabase.rpc("delete_state", {
        p_init_data: getInitData(),
        p_state_id: stateId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["states"] });
      queryClient.invalidateQueries({ queryKey: ["state_rankings"] });
    },
  });
}
