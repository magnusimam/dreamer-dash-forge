import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { usePairAgainOptions, useSetPairAgainPick, useClearPairAgainPick } from "@/hooks/useSupabase";
import { useUser } from "@/contexts/UserContext";
import { RefreshCw, ChevronDown, Loader2, Heart } from "lucide-react";
import { hapticNotification } from "@/lib/telegram";
import { notifyUser } from "@/lib/notifications";

const COST = 50;

export default function PairAgainSection() {
  const { toast } = useToast();
  const { dbUser } = useUser();
  const { data } = usePairAgainOptions();
  const setPick = useSetPairAgainPick();
  const clearPick = useClearPairAgainPick();
  const [open, setOpen] = useState(false);

  const partners = data?.partners ?? [];
  if (!data?.success || partners.length === 0) return null;

  const myPick = data.my_pick;
  const pickedPartner = partners.find((p) => p.id === myPick);
  const wantsMe = partners.filter((p) => p.picked_me && p.id !== myPick);

  const handlePick = async (partnerId: string) => {
    try {
      const result = await setPick.mutateAsync(partnerId);
      if (!result?.success) {
        toast({ title: "Couldn't pick", description: result?.error, variant: "destructive" });
        return;
      }
      const name = result.partner_name;
      const tg = result.partner_telegram_id;
      if (result.status === "paired_now") {
        hapticNotification("success");
        toast({ title: `Paired again with ${name}! 💞`, description: `${COST} DR charged to each of you` });
        if (tg) notifyUser(tg, `💞 <b>You're paired again with ${dbUser?.first_name}!</b>\n\nYou both picked each other, so you're Dream Pairs again this week. ${COST} DR was charged to each of you.`);
      } else if (result.status === "next_week") {
        hapticNotification("success");
        toast({ title: `It's a match with ${name}!`, description: `You'll be paired together at next week's shuffle (${COST} DR each)` });
        if (tg) notifyUser(tg, `💞 <b>It's a match!</b>\n\n${dbUser?.first_name} picked you too. You'll be Dream Pairs again at next week's shuffle (${COST} DR each).`);
      } else if (result.status === "low_balance") {
        toast({ title: "Match, but not enough DR", description: `You both need at least ${COST} DR. Your picks are saved.`, variant: "destructive" });
      } else {
        toast({ title: `You picked ${name}`, description: `If ${name} picks you too, you'll be paired again` });
        if (tg) notifyUser(tg, `💫 <b>${dbUser?.first_name} wants to be your Dream Pair again!</b>\n\nOpen the app → Dream Pair → Pair Again and pick them back to reunite (${COST} DR each).`);
      }
    } catch (err: any) {
      toast({ title: "Error", description: err?.message, variant: "destructive" });
    }
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mb-4 -mt-2">
      <Card className="border-pink-500/20 p-3">
        <button className="w-full flex items-center gap-2" onClick={() => setOpen((o) => !o)}>
          <RefreshCw className="w-4 h-4 text-pink-400" />
          <div className="flex-1 text-left">
            <p className="text-sm font-medium text-foreground">Pair Again</p>
            <p className="text-[11px] text-muted-foreground">
              {pickedPartner
                ? `You picked ${pickedPartner.first_name}${pickedPartner.picked_me ? " — it's a match!" : " — waiting for them"}`
                : wantsMe.length > 0
                  ? `${wantsMe[0].first_name} wants to pair with you again`
                  : "Pick a past partner. If they pick you too, you're paired again"}
            </p>
          </div>
          {wantsMe.length > 0 && <Badge className="bg-pink-500/20 text-pink-400 border-pink-500/30 text-[9px]">{wantsMe.length}</Badge>}
          <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
        </button>

        <AnimatePresence>
          {open && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <p className="text-[10px] text-muted-foreground mt-2 mb-2">
                {COST} DR each, charged only when you're paired. Mutual picks are paired first at the weekly shuffle
                {data.is_grace_day ? ", and today (Monday) a match replaces your new random pair if no partner check-in happened yet." : "."}
              </p>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {partners.map((p) => {
                  const isPick = p.id === myPick;
                  return (
                    <div key={p.id} className="flex items-center gap-2">
                      <Avatar className="w-8 h-8">
                        <AvatarImage src={p.photo_url ?? undefined} />
                        <AvatarFallback>{p.first_name?.[0]}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-foreground truncate">{p.first_name} {p.last_name || ""}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {p.weeks_together} week{p.weeks_together === 1 ? "" : "s"} together
                          {p.picked_me && <span className="text-pink-400"> · picked you <Heart className="inline w-2.5 h-2.5 fill-pink-400" /></span>}
                        </p>
                      </div>
                      {isPick ? (
                        <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={clearPick.isPending}
                          onClick={async () => { await clearPick.mutateAsync(); toast({ title: "Pick cancelled" }); }}>
                          {clearPick.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Cancel"}
                        </Button>
                      ) : (
                        <Button size="sm" className="h-7 text-[11px] bg-pink-600 hover:bg-pink-700 text-white"
                          disabled={setPick.isPending || (dbUser?.balance ?? 0) < COST}
                          onClick={() => handlePick(p.id)}>
                          {setPick.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : p.picked_me ? "Pick back" : "Pick"}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>
    </motion.div>
  );
}
