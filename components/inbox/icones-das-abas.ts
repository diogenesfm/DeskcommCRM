import type { InboxTab } from "@/components/inbox/InboxFilters";
import {
  Archive,
  ChatsCircle,
  CheckCircle,
  Handshake,
  Hourglass,
  Lock,
  Prohibit,
  Robot,
  UserCircle,
} from "@/lib/ui/icons";

/** O ícone de cada aba da Inbox, na faixa e no menu das ocultas. */
export const ICONE_DA_ABA: Record<InboxTab, typeof Robot> = {
  ai: Robot,
  unassigned: Hourglass,
  mine: UserCircle,
  all: ChatsCircle,
  closed: CheckCircle,
  archived: Archive,
  pessoal: Lock,
  parceiros: Handshake,
  spam: Prohibit,
};
