import { useState, useCallback, useEffect, useRef } from "react";
import { useQuery, useMutation, useSubscription } from "@apollo/client/react";
import { SHOWS_QUERY, SHOW_QUERY } from "@/graphql/queries/cinema";
import { RESERVE_SEATS_MUTATION, RUN_SIMULATION_MUTATION, RESET_SHOW_MUTATION } from "@/graphql/mutations/cinema";
import { SEAT_UPDATES_SUBSCRIPTION } from "@/graphql/subscriptions/cinema";
import { SeatGrid } from "@/components/seat-grid";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Loader2, Film, Users } from "lucide-react";

interface Seat {
  id: string;
  row: string;
  number: number;
  status: "AVAILABLE" | "RESERVED";
  version: number;
}

interface Show {
  id: string;
  movieTitle: string;
  startTime: string;
  seats: Seat[];
}

export default function CinemaPage() {
  const [selectedSeats, setSelectedSeats] = useState<Set<string>>(new Set());
  const [seats, setSeats] = useState<Seat[]>([]);

  const { data: showsData, loading: showsLoading } = useQuery(SHOWS_QUERY);
  const shows: Show[] = showsData?.shows?.data ?? [];
  const firstShowId: string | null = shows[0]?.id ?? null;

  const {
    data: showData,
    loading: showLoading,
    error: showError,
  } = useQuery(SHOW_QUERY, {
    variables: { id: firstShowId },
    skip: !firstShowId,
  });

  // Initialize seats from query (initial load only)
  useEffect(() => {
    if (showData?.show?.data?.seats) {
      setSeats(showData.show.data.seats);
    }
  }, [showData]);

  const [reserveSeats, { loading: reserving }] = useMutation(RESERVE_SEATS_MUTATION, {
    onCompleted: (data) => {
      if (data.reserveSeats.status) {
        toast.success(data.reserveSeats.message);
        setSelectedSeats(new Set());
      } else {
        toast.error(data.reserveSeats.message);
      }
    },
    onError: (error) => toast.error(error.message),
  });

  const [runSimulation, { loading: simulationLoading }] = useMutation(RUN_SIMULATION_MUTATION, {
    onCompleted: (data) => {
      const r = data.runConcurrencySimulation.data;
      toast.success(`Simulation: ${r.successful} ok, ${r.failed} failed, ${r.duration}, ${r.doubleBookings} double-bookings`);
    },
    onError: (error) => toast.error(error.message),
  });

  const [resetShow, { loading: resetting }] = useMutation(RESET_SHOW_MUTATION, {
    onCompleted: (data) => {
      if (data.resetShow.status) {
        toast.success(data.resetShow.message);
        setSelectedSeats(new Set());
      }
    },
    onError: (error) => toast.error(error.message),
  });

  const handleReset = useCallback(() => {
    resetShow({ variables: { showId: firstShowId } });
  }, [firstShowId, resetShow]);

  // Track if query loaded seats already (prevent subscription from overwriting on refresh)
  const loadedRef = useRef(false);
  useEffect(() => {
    if (seats.length > 0) loadedRef.current = true;
  }, [seats]);

  // Real-time updates via WebSocket — NO HTTP refetch
  useSubscription(SEAT_UPDATES_SUBSCRIPTION, {
    variables: { showId: firstShowId },
    skip: !firstShowId,
    onData: ({ data: result }) => {
      const updatedSeats = result.data?.seatUpdates?.seats;
      if (updatedSeats && loadedRef.current) {
        setSeats(updatedSeats);
      }
    },
  });

  const toggleSeat = useCallback((seatId: string, status: string) => {
    if (status === "RESERVED") return;
    setSelectedSeats((prev) => {
      const next = new Set(prev);
      if (next.has(seatId)) next.delete(seatId);
      else next.add(seatId);
      return next;
    });
  }, []);

  const handleReserve = useCallback(() => {
    if (selectedSeats.size === 0) {
      toast.error("Select at least one seat");
      return;
    }
    reserveSeats({
      variables: { showId: firstShowId, seatIds: Array.from(selectedSeats) },
    });
  }, [selectedSeats, firstShowId, reserveSeats]);

  const handleSimulation = useCallback(() => {
    runSimulation({
      variables: {
        input: { userCount: 100, seatsPerRequest: 2, requestsFromThirdParty: false },
      },
    });
  }, [runSimulation]);

  if (showsLoading || showLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (!firstShowId || showError) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Card>
          <CardContent className="pt-6">
            <p className="text-destructive">
              {showError?.message || "No show found. Run server seeding first."}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const show: Show = showData!.show.data;
  const reservedCount = seats.filter((s) => s.status === "RESERVED").length;
  const availableCount = seats.length - reservedCount;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">{show.movieTitle}</h1>
          <p className="text-sm text-muted-foreground">
            {new Date(show.startTime).toLocaleString()} &middot; {seats.length} seats
          </p>
        </div>
        <Badge variant="outline" className="text-sm px-3 py-1">
          <Film className="h-4 w-4 mr-1" />
          {availableCount} available / {reservedCount} reserved
        </Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <SeatGrid
            seats={seats}
            selectedSeats={selectedSeats}
            onToggleSeat={toggleSeat}
          />
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Your Selection</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {selectedSeats.size === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Click on available seats to select them
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">
                    {selectedSeats.size} seat{selectedSeats.size > 1 ? "s" : ""} selected
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {Array.from(selectedSeats).map((seatId) => {
                      const seat = seats.find((s) => s.id === seatId);
                      if (!seat) return null;
                      return (
                        <Badge key={seatId} variant="secondary">
                          {seat.row}{seat.number}
                        </Badge>
                      );
                    })}
                  </div>
                  <Button
                    className="w-full"
                    onClick={handleReserve}
                    disabled={reserving}
                  >
                    {reserving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        Reserving...
                      </>
                    ) : (
                      "Reserve Selected Seats"
                    )}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Users className="h-4 w-4" />
                Concurrency Simulation
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-4">
                Simulate 100 concurrent users reserving seats to test the system's
                concurrency guarantees.
              </p>
              <Button
                variant="destructive"
                className="w-full"
                onClick={handleSimulation}
                disabled={simulationLoading}
              >
                {simulationLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Running...
                  </>
                ) : (
                  "Run 100-User Simulation"
                )}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Reset All Seats</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-4">
                Cancel all reservations and set all seats back to available for a new test run.
              </p>
              <Button
                variant="outline"
                className="w-full border-destructive text-destructive hover:bg-destructive/10"
                onClick={handleReset}
                disabled={resetting}
              >
                {resetting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Resetting...
                  </>
                ) : (
                  "Reset All Seats"
                )}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="flex items-center gap-4 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <div className="w-4 h-4 rounded bg-green-500/20 border border-green-500" />
          Available
        </div>
        <div className="flex items-center gap-1">
          <div className="w-4 h-4 rounded bg-red-500/20 border border-red-500" />
          Reserved
        </div>
        <div className="flex items-center gap-1">
          <div className="w-4 h-4 rounded bg-blue-500/20 border border-blue-500" />
          Selected
        </div>
      </div>
    </div>
  );
}
