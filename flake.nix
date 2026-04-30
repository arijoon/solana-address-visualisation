{
  description = "WebGL animation runtime for Solana video explainers";

  inputs = {
    # Pinned to the same nixpkgs-unstable rev as ~/.dotfiles/home-manager/flake.lock
    # (input: nixpkgs-latest). Sharing the rev keeps the binary cache hot.
    nixpkgs.url = "github:nixos/nixpkgs/6368eda62c9775c38ef7f714b2555a741c20c72d";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        nodejs = pkgs.nodejs_22;

        jsTools = [
          nodejs
          pkgs.pnpm
          pkgs.typescript
          pkgs.typescript-language-server
        ];
      in
      {
        devShells.default = pkgs.mkShell {
          packages = jsTools;

          shellHook = ''
            # Keep pnpm's store/state inside the project so it's reproducible
            # and isolated from anything home-manager has set up globally.
            export PNPM_HOME="$PWD/.pnpm"
            export PATH="$PNPM_HOME:$PATH"
            mkdir -p "$PNPM_HOME"

            echo "node:  $(${nodejs}/bin/node --version)"
            echo "pnpm:  $(${pkgs.pnpm}/bin/pnpm --version)"
          '';
        };
      }
    );
}
