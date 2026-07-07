import { Seat } from "./seat";

interface SeatData {
  id: string;
  row: string;
  number: number;
  status: "AVAILABLE" | "RESERVED";
}

interface SeatGridProps {
  seats: SeatData[];
  selectedSeats: Set<string>;
  onToggleSeat: (seatId: string, status: string) => void;
}

export function SeatGrid({ seats, selectedSeats, onToggleSeat }: SeatGridProps) {
  const rows = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-center mb-6">
        <div className="bg-muted rounded-lg px-8 py-2 text-sm text-muted-foreground font-medium">
          SCREEN
        </div>
      </div>

      <div className="space-y-2">
        {rows.map((row) => {
          const rowSeats = seats
            .filter((s) => s.row === row)
            .sort((a, b) => a.number - b.number);

          return (
            <div key={row} className="flex items-center gap-2 justify-center">
              <span className="w-6 text-right text-sm font-medium text-muted-foreground">
                {row}
              </span>
              <div className="flex gap-1.5">
                {rowSeats.map((seat) => (
                  <Seat
                    key={seat.id}
                    seat={seat}
                    isSelected={selectedSeats.has(seat.id)}
                    onToggle={onToggleSeat}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
