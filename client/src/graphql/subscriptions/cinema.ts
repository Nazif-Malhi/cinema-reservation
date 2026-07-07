import { gql } from "@apollo/client";

export const SEAT_UPDATES_SUBSCRIPTION = gql`
  subscription SeatUpdates($showId: ID!) {
    seatUpdates(showId: $showId) {
      showId
      seats {
        id
        row
        number
        status
        version
      }
      timestamp
    }
  }
`;
