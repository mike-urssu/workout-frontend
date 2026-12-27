// Web version only (the iPhone app is built with scripts/ios-device.sh). The Dockerfile runs the type check and tests.
// Jenkins 조직 폴더 mike-urssu가 이 레포(topic homelab-deploy)의 브랜치마다 빌드한다. main만 GHCR에 올리고 배포한다.
// 배포는 homelab-gitops의 이미지 태그를 바꾸는 것이고, Argo CD가 맥미니 k3s에 반영한다.
// 공통 단계(ghcrDocker, deployToGitops)는 homelab-gitops/jenkins-lib에 있다.
@Library('homelab') _

pipeline {
    agent { label 'macbook' }

    options {
        disableConcurrentBuilds()
        timeout(time: 15, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    environment {
        IMAGE = 'ghcr.io/mike-urssu/workout-frontend'
    }

    stages {
        stage('Publish image') {
            when { branch 'main' }
            steps {
                ghcrDocker '''
                    docker build --pull --platform linux/arm64 -t "$IMAGE:$GIT_COMMIT" -t "$IMAGE:latest" .
                    # A broken nginx.conf must not be pushed.
                    docker run --rm "$IMAGE:$GIT_COMMIT" nginx -t
                    docker push "$IMAGE:$GIT_COMMIT"
                    docker push "$IMAGE:latest"
                '''
            }
        }

        // Reverting the GitOps commit is a rollback.
        stage('Deploy') {
            steps {
                deployToGitops('workout-frontend', env.GIT_COMMIT)
            }
        }
    }

    post {
        always {
            cleanWs()
        }
    }
}
