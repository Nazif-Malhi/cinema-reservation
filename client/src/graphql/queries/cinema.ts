import { gql } from "@apollo/client";

export const SHOWS_QUERY = gql`
  query Shows {
    shows {
      status
      message
      data {
        id
        movieTitle
        startTime
      }
    }
  }
`;

export const SHOW_QUERY = gql`
  query Show($id: ID!) {
    show(id: $id) {
      status
      message
      data {
        id
        movieTitle
        startTime
        seats {
          id
          row
          number
          status
          version
        }
      }
    }
  }
`;

export const SEATS_QUERY = gql`
  query Seats($showId: ID!) {
    seats(showId: $showId) {
      status
      message
      data {
        id
        row
        number
        status
        version
      }
    }
  }
`;

export const MY_RESERVATIONS_QUERY = gql`
  query MyReservations {
    myReservations {
      status
      message
      data {
        id
        showId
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
      }
    }
  }
`;
