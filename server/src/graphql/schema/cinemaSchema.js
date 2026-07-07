const cinemaSchema = `#graphql
  enum SeatStatus {
    AVAILABLE
    RESERVED
  }

  enum ReservationStatus {
    CONFIRMED
    CANCELLED
    EXPIRED
  }

  type Seat {
    id: ID!
    showId: ID!
    row: String!
    number: Int!
    status: SeatStatus!
    version: Int!
  }

  type Show {
    id: ID!
    movieTitle: String!
    startTime: DateTime!
    seats: [Seat!]!
  }

  type SeatReservation {
    seatId: ID!
    seat: Seat!
  }

  type Reservation {
    id: ID!
    showId: ID!
    userId: ID!
    status: ReservationStatus!
    seats: [SeatReservation!]!
    createdAt: DateTime!
    expiresAt: DateTime
  }

  type ReservationResult {
    status: Boolean!
    message: String!
    data: Reservation
  }

  type MyReservationsResult {
    status: Boolean!
    message: String!
    data: [Reservation!]
  }

  type ShowResult {
    status: Boolean!
    message: String!
    data: Show
  }

  type ShowsResult {
    status: Boolean!
    message: String!
    data: [Show!]
  }

  type SeatsResult {
    status: Boolean!
    message: String!
    data: [Seat!]
  }

  type SeatUpdatePayload {
    showId: ID!
    seats: [Seat!]!
    timestamp: String!
  }

  input SimulationInput {
    userCount: Int
    seatsPerRequest: Int
    requestsFromThirdParty: Boolean
  }

  type SimulationResult {
    totalRequests: Int!
    successful: Int!
    failed: Int!
    doubleBookings: Int!
    duration: String!
  }

  type SimulationResultPayload {
    status: Boolean!
    message: String!
    data: SimulationResult
  }

  type ResetResultPayload {
    status: Boolean!
    message: String!
    data: ResetResult
  }

  type ResetResult {
    seatsReset: Int!
    reservationsCancelled: Int!
  }

  extend type Query {
    shows: ShowsResult
    show(id: ID!): ShowResult
    seats(showId: ID!): SeatsResult
    myReservations: MyReservationsResult
  }

  extend type Mutation {
    reserveSeats(showId: ID!, seatIds: [ID!]!): ReservationResult!
    cancelReservation(id: ID!): ReservationResult!
    thirdPartyReserveSeats(showId: ID!, seatIds: [ID!]!, apiKey: String!): ReservationResult!
    runConcurrencySimulation(input: SimulationInput): SimulationResultPayload!
    resetShow(showId: ID!): ResetResultPayload!
  }

  extend type Subscription {
    seatUpdates(showId: ID!): SeatUpdatePayload!
  }
`;

export default cinemaSchema;
