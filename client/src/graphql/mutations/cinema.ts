import { gql } from "@apollo/client";

export const RESERVE_SEATS_MUTATION = gql`
  mutation ReserveSeats($showId: ID!, $seatIds: [ID!]!) {
    reserveSeats(showId: $showId, seatIds: $seatIds) {
      status
      message
      data {
        id
        showId
        userId
        status
        seats {
          seatId
          seat {
            id
            row
            number
            status
          }
        }
        createdAt
        expiresAt
      }
    }
  }
`;

export const CANCEL_RESERVATION_MUTATION = gql`
  mutation CancelReservation($id: ID!) {
    cancelReservation(id: $id) {
      status
      message
    }
  }
`;

export const RESET_SHOW_MUTATION = gql`
  mutation ResetShow($showId: ID!) {
    resetShow(showId: $showId) {
      status
      message
      data {
        seatsReset
        reservationsCancelled
      }
    }
  }
`;

export const RUN_SIMULATION_MUTATION = gql`
  mutation RunConcurrencySimulation($input: SimulationInput) {
    runConcurrencySimulation(input: $input) {
      status
      message
      data {
        totalRequests
        successful
        failed
        doubleBookings
        duration
      }
    }
  }
`;
