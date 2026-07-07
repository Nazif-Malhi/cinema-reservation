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
import type { ApolloError } from "@apollo/client";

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

  // Initialize seats from query ONCE (never overwrite subscription updates)
  const initializedRef = useRef(false);
  useEffect(() => {
    if (showData?.show?.data?.seats && !initializedRef.current) {
      setSeats(showData.show.data.seats);
      initializedRef.current = true;
    }
  }, [showData]);

  // Snapshot for optimistic rollback
  const seatsSnapshotRef = useRef<Seat[] | null>(null);
  const optimisticSeatIdsRef = useRef<Set<string>>(new Set());

  const [reserveSeats, { loading: reserving }] = useMutation(RESERVE_SEATS_MUTATION, {
    onCompleted: (data) => {
      optimisticSeatIdsRef.current = new Set();
      if (data.reserveSeats.status) {
        const expiresAt = data.reserveSeats.data?.expiresAt;
        const msg = expiresAt
          ? `${data.reserveSeats.message} (expires ${new Date(expiresAt).toLocaleTimeString()})`
          : data.reserveSeats.message;
        toast.success(msg);
        setSelectedSeats(new Set());
      } else {
        toast.error(data.reserveSeats.message);
        // Rollback on business-logic failure (e.g. seat already taken)
        if (seatsSnapshotRef.current) {
          setSeats(seatsSnapshotRef.current);
          seatsSnapshotRef.current = null;
        }
      }
    },
    onError: (error: ApolloError) => {
      optimisticSeatIdsRef.current = new Set();
      toast.error(error.message);
      // Rollback on network/API error
      if (seatsSnapshotRef.current) {
        setSeats(seatsSnapshotRef.current);
        seatsSnapshotRef.current = null;
      }
    },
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

  // Real-time updates via WebSocket — NO HTTP refetch
  useSubscription(SEAT_UPDATES_SUBSCRIPTION, {
    variables: { showId: firstShowId },
    skip: !firstShowId,
    onData: ({ data: result }) => {
      const updatedSeats = result.data?.seatUpdates?.seats;
      if (updatedSeats) {
        setSeats(updatedSeats);
      }
    },
    onError: (error) => console.error("❌ Subscription error:", error),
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

    const seatIds = Array.from(selectedSeats);

    // Snapshot for rollback
    seatsSnapshotRef.current = seats;
    optimisticSeatIdsRef.current = new Set(seatIds);

    // Optimistic update — mark selected seats as RESERVED immediately
    setSeats((prev) =>
      prev.map((s) =>
        seatIds.includes(s.id) ? { ...s, status: "RESERVED" as const } : s,
      ),
    );
    setSelectedSeats(new Set());

    reserveSeats({
      variables: { showId: firstShowId, seatIds },
    });
  }, [selectedSeats, firstShowId, reserveSeats, seats]);

  const [simulateThirdParty, setSimulateThirdParty] = useState(false);

  const handleSimulation = useCallback(() => {
    runSimulation({
      variables: {
        input: { userCount: 100, seatsPerRequest: 2, requestsFromThirdParty: simulateThirdParty },
      },
    });
  }, [runSimulation, simulateThirdParty]);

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
              <label className="flex items-center gap-2 text-sm mb-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simulateThirdParty}
                  onChange={(e) => setSimulateThirdParty(e.target.checked)}
                  className="accent-destructive"
                />
                Route via third-party API
              </label>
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
