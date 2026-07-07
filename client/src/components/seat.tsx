import { cn } from "@/lib/utils";

interface SeatData {
  id: string;
  row: string;
  number: number;
  status: "AVAILABLE" | "RESERVED";
}

interface SeatProps {
  seat: SeatData;
  isSelected: boolean;
  onToggle: (seatId: string, status: string) => void;
}

export function Seat({ seat, isSelected, onToggle }: SeatProps) {
  const isReserved = seat.status === "RESERVED";

  return (
    <button
      onClick={() => onToggle(seat.id, seat.status)}
      disabled={isReserved}
      className={cn(
        "w-10 h-10 rounded-t-lg border-2 text-xs font-bold transition-all",
        "hover:scale-110 active:scale-95",
        isReserved &&
          "bg-red-500/20 border-red-500 text-red-700 cursor-not-allowed hover:scale-100",
        isSelected &&
          "bg-blue-500/30 border-blue-500 text-blue-700 shadow-md",
        !isReserved &&
          !isSelected &&
          "bg-green-500/20 border-green-500 text-green-700 hover:bg-green-500/30",
      )}
      title={`${seat.row}${seat.number} - ${isReserved ? "Reserved" : isSelected ? "Selected" : "Available"}`}
    >
      {seat.number}
    </button>
  );
}
