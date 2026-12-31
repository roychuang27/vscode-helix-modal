{
  description = "Pure-JS Helix modal editing extension for VS Code and Antigravity IDE";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux", "aarch64-linux", "x86_64-darwin", "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system:
        f (import nixpkgs { inherit system; }));
    in {
      packages = forAllSystems (pkgs: {
        default = pkgs.stdenv.mkDerivation {
          pname = "vscode-helix-modal";
          version = "0.1.0";
          src = ./.;
          nativeBuildInputs = with pkgs; [ nodejs ];
          buildInputs = with pkgs; [  ];
          buildPhase = ''
            runHook preBuild
            mkdir -p "$out" "$TMPDIR/home"
            export HOME="$TMPDIR/home"
            ./build.sh --prefix "$out"
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            runHook postInstall
          '';
          meta = {
            description = "Pure-JS Helix modal editing extension for VS Code and Antigravity IDE";
            license = pkgs.lib.licenses.mit;
            platforms = pkgs.lib.platforms.all;
          };
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          inputsFrom = [ self.packages.${pkgs.system}.default ];
        };
      });
    };
}
